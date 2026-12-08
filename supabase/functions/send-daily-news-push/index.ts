// supabase/functions/send-daily-news-push/index.ts
//
// Scheduled daily at 06:00 UTC (07:00 AM WAT across Nigeria).
// Sends at most ONE relevant local safety update per opted-in user on the
// dedicated `safety_updates` Android notification channel so users can turn
// off morning updates independently without disabling emergency SOS alerts.
//
// Required secrets (already used by ingest-news / enrich-news):
//   NEWS_CRON_SECRET          — shared secret verified via x-cron-secret
//   SUPABASE_URL              — injected by Supabase
//   SUPABASE_SERVICE_ROLE_KEY — injected by Supabase

import { createClient } from "npm:@supabase/supabase-js@^2";
import { CRON_SECRET_HEADER, secretMatches } from "../_shared/auth.ts";
import {
  type DailyNewsCandidate,
  type DailyPushUser,
  MAX_NEWS_AGE_HOURS,
  formatDailyNewsNotification,
  pickBestDailyNewsItem,
} from "./rank.ts";

const SUPABASE_URL     = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const NEWS_CRON_SECRET = Deno.env.get("NEWS_CRON_SECRET");

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;
const MIN_HOURS_BETWEEN_DAILY_PUSHES = 20;

interface ExpoTicket {
  status: "ok" | "error";
  details?: { error?: string };
}

async function sendInBatches(messages: Record<string, unknown>[]): Promise<ExpoTicket[]> {
  const tickets: ExpoTicket[] = [];
  for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
    const batch = messages.slice(i, i + EXPO_BATCH_SIZE);
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(batch),
    });

    if (!res.ok) {
      console.error("[send-daily-news-push] Expo rejected batch:", await res.text());
      tickets.push(...batch.map(() => ({ status: "error" as const })));
      continue;
    }

    const json = (await res.json()) as { data?: ExpoTicket[] };
    const batchTickets = json.data ?? [];
    for (let j = 0; j < batch.length; j++) {
      tickets.push(batchTickets[j] ?? { status: "error" });
    }
  }
  return tickets;
}

Deno.serve(async (req) => {
  if (!(await secretMatches(req.headers.get(CRON_SECRET_HEADER), NEWS_CRON_SECRET))) {
    return new Response("unauthorized", { status: 401 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const now = new Date();
  const nowMs = now.getTime();
  const candidateCutoff = new Date(nowMs - MAX_NEWS_AGE_HOURS * 60 * 60 * 1000).toISOString();
  const dailyWindowCutoff = new Date(nowMs - MIN_HOURS_BETWEEN_DAILY_PUSHES * 60 * 60 * 1000).toISOString();
  const dedupCutoff = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString();

  // 1. Fetch fresh, verified news candidates from the past 30 hours
  const { data: newsRows, error: newsErr } = await db
    .from("news_items")
    .select("id, headline, severity, confidence, state_code, lga_code, is_national, published_at")
    .is("unpublished_at", null)
    .gte("published_at", candidateCutoff)
    .order("published_at", { ascending: false })
    .limit(250);

  if (newsErr) {
    console.error("[send-daily-news-push] news fetch error:", newsErr.message);
    return new Response("db error", { status: 500 });
  }

  const candidates = (newsRows ?? []) as DailyNewsCandidate[];
  if (candidates.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_recent_news" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 2. Fetch users who kept both global push AND daily safety updates enabled
  const { data: profileRows, error: profileErr } = await db
    .from("profiles")
    .select("id, expo_push_token, last_state_code, last_lga_code, updates_channel_ready")
    .eq("push_enabled", true)
    .eq("news_push_enabled", true)
    .like("expo_push_token", "ExponentPushToken%");

  if (profileErr) {
    console.error("[send-daily-news-push] profiles fetch error:", profileErr.message);
    return new Response("db error", { status: 500 });
  }

  const users = (profileRows ?? []) as DailyPushUser[];
  if (users.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_eligible_users" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 3. Read recent news_push_log entries to guarantee 1/day cap & zero repeats
  const { data: logRows, error: logErr } = await db
    .from("news_push_log")
    .select("user_id, news_id, sent_at")
    .gte("sent_at", dedupCutoff);

  if (logErr) {
    console.error("[send-daily-news-push] log fetch error:", logErr.message);
    return new Response("db error", { status: 500 });
  }

  const pushedTodayUsers = new Set<string>();
  const userSeenNews = new Map<string, Set<string>>();

  for (const row of logRows ?? []) {
    if (row.sent_at >= dailyWindowCutoff) {
      pushedTodayUsers.add(row.user_id);
    }
    let set = userSeenNews.get(row.user_id);
    if (!set) {
      set = new Set<string>();
      userSeenNews.set(row.user_id, set);
    }
    set.add(row.news_id);
  }

  // 4. Select best item per user & claim slot atomically in DB before dispatching
  const messages: Record<string, unknown>[] = [];
  const recipientIds: string[] = [];

  for (const user of users) {
    if (pushedTodayUsers.has(user.id)) continue;

    const seen = userSeenNews.get(user.id) ?? new Set<string>();
    const best = pickBestDailyNewsItem(candidates, user, seen, nowMs);
    if (!best) continue;

    const { data: claimed, error: claimErr } = await db.rpc("claim_news_push", {
      p_user_id: user.id,
      p_news_id: best.id,
    });

    if (claimErr) {
      console.warn(`[send-daily-news-push] claim failed for user=${user.id}:`, claimErr.message);
      continue;
    }
    if (!claimed) continue;

    messages.push(formatDailyNewsNotification(best, user));
    recipientIds.push(user.id);
  }

  if (messages.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_matched_updates" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 5. Dispatch Expo push batches & purge dead tokens
  const tickets = await sendInBatches(messages);
  const deadIds: string[] = [];
  let sentCount = 0;

  tickets.forEach((ticket, idx) => {
    if (ticket.status === "ok") {
      sentCount += 1;
    } else if (ticket.details?.error === "DeviceNotRegistered") {
      deadIds.push(recipientIds[idx]);
    }
  });

  if (deadIds.length > 0) {
    await db.from("profiles").update({ expo_push_token: null }).in("id", deadIds);
  }

  return new Response(
    JSON.stringify({ sent: sentCount, attempted: messages.length, deadTokensPurged: deadIds.length }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});
