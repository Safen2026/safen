import { markSeen, type NewsAlert } from './newsAlerts';
import { openFeed, showNewsBanner } from './showNewsBanner';

/** Reads a news push payload; null unless it is a well-formed news_alert. */
export function newsAlertFromPush(data: unknown, title: string | null): NewsAlert | null {
  const d = data as { type?: unknown; newsId?: unknown } | null | undefined;
  if (!d || d.type !== 'news_alert' || typeof d.newsId !== 'string') return null;
  return { id: d.newsId, headline: title ?? '', severity: 'warning' };
}

/**
 * Decides how a push received in the foreground is shown. News pushes become
 * an in-app banner (once per story); everything else keeps the OS banner.
 */
export function foregroundBehaviour(data: unknown, title: string | null): { showOsBanner: boolean } {
  const alert = newsAlertFromPush(data, title);
  if (!alert) return { showOsBanner: true };
  showNewsBanner([alert], openFeed);
  return { showOsBanner: false };
}

/** Tap on a push (warm or cold start): news pushes open the feed. */
export function handleNewsPushTap(data: unknown): void {
  const alert = newsAlertFromPush(data, null);
  if (!alert) return;
  markSeen(alert.id);
  openFeed();
}
