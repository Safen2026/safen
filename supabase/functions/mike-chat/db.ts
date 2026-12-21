// The real dependencies for mike-chat. The service role is used only for mike_access_for,
// claim_mike_message, reading app_settings.mike_model and finishing the usage row.
// Updates use the user's own client. Logs hold fixed error codes only.

import Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { buildSystemPrompt } from "./prompt.ts";
import { askModel, type ProviderResult } from "./provider.ts";
import { loadUpdates } from "./updates.ts";
import type { ChatDeps, RequestDeps } from "./index.ts";

const MODELS = ["claude-opus-5-5", "claude-haiku-5-5"];

const log = (code: string) => console.error(`[mike-chat] ${code}`);

function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

function userClient(jwt: string): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

async function readModel(service: SupabaseClient): Promise<string | null> {
  const { data, error } = await service.from("app_settings").select("mike_model").limit(1).maybeSingle();
  if (error) return null;
  const model = (data as { mike_model?: string } | null)?.mike_model;
  return model && MODELS.includes(model) ? model : null;
}

export function requestDeps(): RequestDeps {
  const service = serviceClient();
  const tokens = new Map<string, string>(); // verified jwt for this request's user, by user id
  return {
    async verifyUser(jwt) {
      try {
        const { data, error } = await userClient(jwt).auth.getUser(jwt);
        if (error || !data.user) return null;
        tokens.set(data.user.id, jwt);
        return data.user.id;
      } catch {
        return null;
      }
    },
    forUser(userId) {
      const userDb = userClient(tokens.get(userId)!);
      tokens.delete(userId);
      return chatDeps(service, userDb, userId);
    },
  };
}

function chatDeps(service: SupabaseClient, userDb: SupabaseClient, userId: string): ChatDeps {
  return {
    async hasAccess() {
      const { data, error } = await service.rpc("mike_access_for", { p_user: userId });
      if (error) { log("access_failed"); throw new Error("access"); }
      return data === true;
    },
    async claim() {
      const { data, error } = await service.rpc("claim_mike_message", { p_user: userId });
      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) { log("claim_failed"); throw new Error("claim"); }
      return { allowed: row.allowed === true, remaining: Number(row.remaining ?? 0), usageId: row.usage_id ?? null };
    },
    async ask(messages, signal): Promise<ProviderResult> {
      const fail = (error: ProviderResult["error"], code: string): ProviderResult => {
        log(code);
        return { ok: false, raw: "", error, usage: { input: 0, output: 0 } };
      };
      const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
      if (!apiKey) return fail("http", "no_api_key");
      const model = await readModel(service);
      if (model === null) return fail("http", "no_model");
      const result = await askModel(buildSystemPrompt(), messages, {
        model, signal, client: new Anthropic({ apiKey }),
      });
      if (!result.ok) log(`provider_${result.error ?? "unknown"}`);
      return result;
    },
    async updates() {
      try {
        return await loadUpdates(userDb, userId, new Date());
      } catch {
        log("updates_failed");
        throw new Error("updates");
      }
    },
    async finish(usageId, outcome, usage, latencyMs) {
      const { error } = await service.from("ai_usage_log").update({
        outcome, input_tokens: usage.input, output_tokens: usage.output, latency_ms: latencyMs,
      }).eq("id", usageId).eq("function_name", "mike-chat");
      if (error) { log("finish_failed"); throw new Error("finish"); }
    },
  };
}
