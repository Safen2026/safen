export type NewsAlert = {
  id: string;
  headline: string;
  severity: 'warning' | 'critical';
};

const MAX_SEEN = 200;
// Insertion-ordered, so the first key is always the oldest.
const seen = new Set<string>();

/** Keeps only well-formed warning/critical entries from the server payload. */
export function parseAlerts(data: unknown): NewsAlert[] {
  if (!Array.isArray(data)) return [];
  const out: NewsAlert[] = [];
  for (const e of data) {
    if (!e || typeof e !== 'object') continue;
    const { id, headline, severity } = e as Record<string, unknown>;
    if (typeof id !== 'string' || !id) continue;
    if (typeof headline !== 'string' || !headline) continue;
    if (severity !== 'warning' && severity !== 'critical') continue;
    out.push({ id, headline, severity });
  }
  return out;
}

/** True the first time an id is seen; false after. Remembers the last 200. */
export function markSeen(id: string): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value as string);
  return true;
}

export function resetSeenForTests(): void {
  seen.clear();
}

export function bannerContent(
  alerts: NewsAlert[],
): { title: string; subtitle?: string } | null {
  if (alerts.length === 0) return null;
  if (alerts.length === 1) return { title: alerts[0].headline };
  return {
    title: `${alerts.length} new safety alerts near you`,
    subtitle: alerts[0].headline,
  };
}
