// Rule for which news stories earn a phone push (everything else stays feed-only).

export const PUSH_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const PUSHWORTHY_SEVERITIES = ["warning", "critical"];

export interface AlertCandidate {
  severity: string;
  state_code: string | null;
  published_at: string;
}

/** Warning/critical, tied to a state, published within the last 6 h (not in the future). */
export function isPushworthy(item: AlertCandidate, now: Date): boolean {
  if (!PUSHWORTHY_SEVERITIES.includes(item.severity)) return false;
  if (!item.state_code) return false;
  const age = now.getTime() - new Date(item.published_at).getTime();
  return age >= 0 && age <= PUSH_MAX_AGE_MS;
}

/** Push/banner body: the summary when non-empty, otherwise the publisher. */
export function alertBody(item: { summary: string | null; source_name: string }): string {
  const summary = item.summary?.trim();
  return summary ? summary : `Reported by ${item.source_name}.`;
}
