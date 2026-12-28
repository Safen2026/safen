// Triggered by a Postgres trigger on news_items INSERT: POST { record: { id } } with
// x-webhook-secret. Message content always comes from the DB row, never the body.
// Secrets: NEWS_WEBHOOK_SECRET (plus the injected SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).

import { createClient } from "@supabase/supabase-js";
import { secretMatches, WEBHOOK_SECRET_HEADER } from "../_shared/auth.ts";
import { sendInBatches } from "../_shared/expoPush.ts";
import { type NewsRow, type NotifyDeps, runNotify } from "./run.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const NEWS_WEBHOOK_SECRET = Deno.env.get("NEWS_WEBHOOK_SECRET");

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const deps: NotifyDeps = {
  async loadItem(id) {
    const { data, error } = await db
      .from("news_items")
      .select("id, headline, summary, source_name, severity, state_code, published_at")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return (data as NewsRow | null) ?? null;
  },

  async listRecipients(stateCode) {
    const { data, error } = await db
      .from("profiles")
      .select("id, expo_push_token, push_enabled")
      .eq("last_state_code", stateCode)
      .not("expo_push_token", "is", null);
    if (error) throw error;
    return data ?? [];
  },

  async claim(userId, newsId) {
    const { data, error } = await db.rpc("claim_news_push", {
      p_user_id: userId,
      p_news_id: newsId,
    });
    if (error) throw error;
    return data === true;
  },

  send: (messages) => sendInBatches(messages),

  async clearTokens(userIds) {
    const { error } = await db.from("profiles").update({ expo_push_token: null }).in("id", userIds);
    if (error) console.error("[notify-news] Failed to purge dead tokens:", error.message);
  },

  now: () => new Date(),
};

Deno.serve(async (req) => {
  if (!(await secretMatches(req.headers.get(WEBHOOK_SECRET_HEADER), NEWS_WEBHOOK_SECRET))) {
    console.warn("[notify-news] Rejected: bad or missing webhook secret.");
    return new Response("unauthorized", { status: 401 });
  }

  let payload: { record?: { id?: unknown } | null };
  try {
    payload = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  const newsId = payload?.record?.id;
  if (typeof newsId !== "string") return new Response("missing record.id", { status: 400 });

  try {
    const result = await runNotify(newsId, deps);
    console.log(`[notify-news] news=${newsId} status=${result.status} sent=${result.sent}`);
    if (result.status === "not_found") return new Response("not found", { status: 404 });
    return Response.json(result);
  } catch (err) {
    console.error("[notify-news] fatal:", err);
    return new Response("notify failed", { status: 500 });
  }
});
