// The real dependencies for mike-chat. The service role is used only for mike_access_for,
// claim_mike_message, reading app_settings.mike_model and finishing the usage row.
// Updates use the user's own client. Logs hold fixed error codes only.
// Nothing here reads the environment: main.ts passes the configuration in, so tests can use a fake fetch.

import Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { buildSystemPrompt } from "./prompt.ts";
import { askModel, type ProviderResult } from "./provider.ts";
import { loadUpdates } from "./updates.ts";
import type { ChatDeps, RequestDeps } from "./index.ts";

const MODELS = ["claude-opus-5-5", "claude-haiku-5-5"];

export interface DbConfig {
  url: string;
  anonKey: string;
  serviceKey: string;
  /** Null when the secret is missing: every model call then returns `unavailable`. */
  anthropicKey: string | null;
  fetch?: typeof fetch;
}

const log = (code: string) => console.error(`[mike-chat] ${code}`);

const options = (cfg: DbConfig, headers?: Record<string, string>) => ({
  auth: { persistSession: false, autoRefreshToken: false },
  global: { ...(cfg.fetch ? { fetch: cfg.fetch } : {}), ...(headers ? { headers } : {}) },
});

/** Resolves with the value, or null as soon as the signal aborts. */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, () => resolve(null)).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function readModel(service: SupabaseClient): Promise<string | null> {
  try {
    const { data, error } = await service.from("app_settings").select("mike_model").limit(1).maybeSingle();
    if (error) return null;
    const model = (data as { mike_model?: string } | null)?.mike_model;
    return model && MODELS.includes(model) ? model : null;
  } catch {
    return null;
  }
}

export function requestDeps(cfg: DbConfig): RequestDeps {
  const service = createClient(cfg.url, cfg.serviceKey, options(cfg));
  return {
    async verifyUser(jwt) {
      try {
        const { data, error } = await createClient(cfg.url, cfg.anonKey, options(cfg)).auth.getUser(jwt);
        if (error) {
          // A rejected token is a client error; a network failure or a server error is an outage.
          const status = (error as { status?: number }).status;
          const outage = !status || status >= 500 || status === 429 || /Retryable|Unknown/.test(error.name);
          return { ok: false, reason: outage ? "unavailable" : "invalid" };
        }
        return data.user ? { ok: true, userId: data.user.id } : { ok: false, reason: "invalid" };
      } catch {
        return { ok: false, reason: "unavailable" };
      }
    },
    forUser(userId, jwt) {
      const userDb = createClient(cfg.url, cfg.anonKey, options(cfg, { Authorization: `Bearer ${jwt}` }));
      return chatDeps(cfg, service, userDb, userId);
    },
  };
}

function chatDeps(cfg: DbConfig, service: SupabaseClient, userDb: SupabaseClient, userId: string): ChatDeps {
  let model: Promise<string | null> | undefined; // read once per request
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
    async ask(messages, signal, onCallStarted): Promise<ProviderResult> {
      const fail = (code: string): ProviderResult => {
        log(code);
        return { ok: false, raw: "", error: "http", usage: { input: 0, output: 0 } };
      };
      if (!cfg.anthropicKey) return fail("no_api_key");
      model ??= readModel(service);
      const name = await untilAborted(model, signal); // a slow setting read ends at the deadline
      if (name === null) return fail(signal.aborted ? "model_timeout" : "no_model");
      if (signal.aborted) return fail("model_timeout"); // nothing was sent, so nothing was spent
      onCallStarted?.();
      const result = await askModel(buildSystemPrompt(), messages, {
        model: name, signal,
        client: new Anthropic({ apiKey: cfg.anthropicKey, ...(cfg.fetch ? { fetch: cfg.fetch } : {}) }),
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
