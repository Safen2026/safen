import { deadTokenRecipients, type ExpoTicket } from "../_shared/expoPush.ts";
import { alertBody, isPushworthy } from "../_shared/newsAlert.ts";

export interface NewsRow {
  id: string;
  headline: string;
  summary: string | null;
  source_name: string;
  severity: string;
  state_code: string | null;
  published_at: string;
}

export interface NotifyDeps {
  loadItem(id: string): Promise<NewsRow | null>;
  /** Everyone whose last known area is in this state. */
  listRecipients(
    stateCode: string,
  ): Promise<{ id: string; expo_push_token: string | null; push_enabled: boolean | null }[]>;
  claim(userId: string, newsId: string): Promise<boolean>;
  send(messages: Record<string, unknown>[]): Promise<ExpoTicket[]>;
  clearTokens(userIds: string[]): Promise<void>;
  now(): Date;
}

export type NotifyStatus = "sent" | "not_found" | "not_pushworthy" | "no_recipients";

export async function runNotify(
  newsId: string,
  deps: NotifyDeps,
): Promise<{ status: NotifyStatus; sent: number }> {
  const item = await deps.loadItem(newsId);
  if (!item) return { status: "not_found", sent: 0 };
  if (!isPushworthy(item, deps.now())) return { status: "not_pushworthy", sent: 0 };

  const recipients = await deps.listRecipients(item.state_code!);
  const body = alertBody(item);
  const queuedIds: string[] = [];
  const messages: Record<string, unknown>[] = [];

  for (const r of recipients) {
    if (r.push_enabled === false) continue;
    if (!r.expo_push_token?.startsWith("ExponentPushToken")) continue;
    // Claim enforces the per-user daily cap; a refusal skips only this recipient.
    // A thrown claim (e.g. a transient RPC error) skips this recipient, not the run.
    let claimed = false;
    try {
      claimed = await deps.claim(r.id, item.id);
    } catch (e) {
      console.error(`notify-news: claim failed for ${r.id}`, e);
    }
    if (!claimed) continue;
    queuedIds.push(r.id);
    messages.push({
      to: r.expo_push_token,
      sound: "default",
      title: item.headline,
      body,
      priority: "normal",
      channelId: "news",
      data: { type: "news_alert", newsId: item.id },
    });
  }

  if (messages.length === 0) return { status: "no_recipients", sent: 0 };

  const tickets = await deps.send(messages);
  const dead = deadTokenRecipients(queuedIds, tickets);
  if (dead.length > 0) await deps.clearTokens(dead);

  return { status: "sent", sent: tickets.filter((t) => t.status === "ok").length };
}
