/**
 * Pure relevance-ranking & message-formatting helpers for the 7:00 AM WAT
 * daily safety update push notification.
 * Zero runtime imports so both Deno Edge Functions and Jest unit tests share it.
 */

export const DEFAULT_CHANNEL_ID = 'default';
export const SAFETY_UPDATES_CHANNEL_ID = 'safety_updates';
export const MAX_NEWS_AGE_HOURS = 30;

export interface DailyNewsCandidate {
  id: string;
  headline: string;
  severity: 'info' | 'caution' | 'warning' | 'critical';
  confidence: number | null;
  state_code: string | null;
  lga_code: string | null;
  is_national: boolean;
  published_at: string;
}

export interface DailyPushUser {
  id: string;
  expo_push_token: string;
  last_state_code: string | null;
  last_lga_code: string | null;
  updates_channel_ready?: boolean | null;
}

const SEVERITY_WEIGHT: Record<DailyNewsCandidate['severity'], number> = {
  critical: 4.0,
  warning: 3.0,
  caution: 2.0,
  info: 1.0,
};

/**
 * Scores a news item for a specific user based on:
 * 1. Geographic proximity (same LGA > same State > national important alert)
 * 2. Severity
 * 3. Freshness (12h half-life, zero after 30h)
 * 4. Confidence
 */
export function scoreNewsForUser(
  item: DailyNewsCandidate,
  user: DailyPushUser,
  nowMs: number = Date.now(),
): number {
  const publishedMs = Date.parse(item.published_at);
  if (!Number.isFinite(publishedMs)) return 0;

  const ageHours = Math.max(0, (nowMs - publishedMs) / (1000 * 60 * 60));
  if (ageHours > MAX_NEWS_AGE_HOURS) return 0;

  let proximityWeight = 0;
  if (user.last_lga_code && item.lga_code && item.lga_code === user.last_lga_code) {
    proximityWeight = 3.0;
  } else if (user.last_state_code && item.state_code && item.state_code === user.last_state_code) {
    proximityWeight = 1.8;
  } else if (
    item.is_national &&
    (item.severity === 'critical' || item.severity === 'warning' || !user.last_state_code)
  ) {
    proximityWeight = 1.0;
  }

  if (proximityWeight === 0) return 0;

  const severityWeight = SEVERITY_WEIGHT[item.severity] ?? 1.0;
  const recencyDecay = Math.pow(0.5, ageHours / 12);
  const confidence = item.confidence != null && item.confidence > 0 ? item.confidence : 0.8;

  return proximityWeight * severityWeight * recencyDecay * confidence;
}

/**
 * Selects the single highest-scoring unseen news item for a user.
 */
export function pickBestDailyNewsItem(
  items: DailyNewsCandidate[],
  user: DailyPushUser,
  alreadySentNewsIds: ReadonlySet<string>,
  nowMs: number = Date.now(),
): DailyNewsCandidate | null {
  let bestItem: DailyNewsCandidate | null = null;
  let bestScore = 0;

  for (const item of items) {
    if (alreadySentNewsIds.has(item.id)) continue;
    const score = scoreNewsForUser(item, user, nowMs);
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestItem;
}

function truncateHeadline(text: string, maxLength = 140): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 3).trimEnd()}...`;
}

/**
 * Formats an Expo push notification routed strictly to the separate
 * `safety_updates` channel so users can mute updates without muting SOS alerts.
 */
export function formatDailyNewsNotification(
  item: DailyNewsCandidate,
  user: DailyPushUser,
): Record<string, unknown> {
  let title = 'Morning Safety Briefing';
  if (user.last_lga_code && item.lga_code === user.last_lga_code) {
    title = 'Morning Update · Near You';
  } else if (!user.last_state_code || (item.is_national && item.state_code !== user.last_state_code)) {
    title = 'Nigeria Safety Briefing';
  }

  return {
    to: user.expo_push_token,
    sound: 'default',
    title,
    body: truncateHeadline(item.headline),
    priority: 'normal',
    // Keep queued in FCM/APNs for 12 hours if the user's phone is off at 7:00 AM,
    // while expiring before next morning's briefing so stale alerts don't pile up.
    ttl: 12 * 60 * 60,
    // Fall back to 'default' for older app installs that haven't created 'safety_updates' yet,
    // preventing Android 8+ from silently dropping notifications for unknown channel IDs.
    channelId: user.updates_channel_ready ? SAFETY_UPDATES_CHANNEL_ID : DEFAULT_CHANNEL_ID,
    data: {
      type: 'safety_update',
      screen: 'updates',
      newsId: item.id,
    },
  };
}
