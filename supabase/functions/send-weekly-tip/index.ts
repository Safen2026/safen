// supabase/functions/send-weekly-tip/index.ts
//
// Scheduled every Monday at 06:00 UTC (07:00 AM WAT across Nigeria).
// Sends one concise, rotating safety tip or readiness reminder to opted-in users
// on the `safety_updates` Android channel so users can mute weekly tips
// independently without disabling emergency SOS alerts.
//
// Required secrets (set in Supabase Vault & Edge Functions Secrets):
//   NEWS_CRON_SECRET          — shared secret verified via x-cron-secret
//   SUPABASE_URL              — injected automatically by Supabase
//   SUPABASE_SERVICE_ROLE_KEY — injected automatically by Supabase

import { createClient } from "@supabase/supabase-js";
import { CRON_SECRET_HEADER, secretMatches } from "../_shared/auth.ts";
import { deadTokenRecipients, sendInBatches } from "../_shared/expoPush.ts";
import { buildWeeklyTipMessages, pickWeeklyTip, type WeeklyTipRecipient } from "./tips.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const NEWS_CRON_SECRET = Deno.env.get("NEWS_CRON_SECRET");

Deno.serve(async (req) => {
  if (!(await secretMatches(req.headers.get(CRON_SECRET_HEADER), NEWS_CRON_SECRET))) {
    return new Response("unauthorized", { status: 401 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const { data: profiles, error: profileErr } = await db
    .from("profiles")
    .select("id, expo_push_token, push_enabled, news_push_enabled, updates_channel_ready")
    .eq("push_enabled", true)
    .eq("news_push_enabled", true)
    .like("expo_push_token", "ExponentPushToken%");

  if (profileErr) {
    console.error("[send-weekly-tip] profiles fetch error:", profileErr.message);
    return new Response("db error", { status: 500 });
  }

  const tip = pickWeeklyTip(new Date());
  const { messages, recipientIds } = buildWeeklyTipMessages(
    (profiles ?? []) as WeeklyTipRecipient[],
    tip,
  );

  if (messages.length === 0) {
    return Response.json({ sent: 0, tipId: tip.id, reason: "no_eligible_users" });
  }

  const tickets = await sendInBatches(messages);
  const deadIds = deadTokenRecipients(recipientIds, tickets);

  if (deadIds.length > 0) {
    const { error: purgeErr } = await db
      .from("profiles")
      .update({ expo_push_token: null })
      .in("id", deadIds);
    if (purgeErr) {
      console.error("[send-weekly-tip] failed to purge dead tokens:", purgeErr.message);
    }
  }

  const sent = tickets.filter((t) => t.status === "ok").length;
  console.log(`[send-weekly-tip] tip=${tip.id} sent=${sent} attempted=${messages.length} purged=${deadIds.length}`);

  return Response.json({
    sent,
    attempted: messages.length,
    tipId: tip.id,
    deadTokensPurged: deadIds.length,
  });
});
