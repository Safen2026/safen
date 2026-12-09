import { supabase } from './supabase';
import { parseAlerts, type NewsAlert } from './newsAlerts';

export type FeedSeverity = 'info' | 'caution' | 'warning' | 'critical';

export interface FeedRow {
  kind        : 'news' | 'community';
  id          : string;
  headline    : string;
  summary     : string;
  advice      : string | null;
  category    : string;
  severity    : FeedSeverity;
  occurred_at : string;
  state_code  : string | null;
  lga_code    : string | null;
  lat         : number | null;
  lng         : number | null;
  source_label: string;
  deep_link   : string | null;
}

export interface AreaRef {
  stateCode: string | null;
  lgaCode  : string | null;
  /** Community incidents carry a centroid but no LGA, so they match by distance. */
  lat      : number | null;
  lng      : number | null;
}

export async function fetchAreaFeed(
  area: AreaRef,
  limit: number,
  before?: string | null,
): Promise<FeedRow[]> {
  const { data, error } = await supabase.rpc('get_area_feed', {
    p_state_code: area.stateCode,
    p_lga_code  : area.lgaCode,
    p_lat       : area.lat,
    p_lng       : area.lng,
    p_limit     : limit,
    p_before    : before ?? null,
  });
  if (error) throw error;
  return (data ?? []) as FeedRow[];
}

/** A local smoke call took ~16s of wall time, so leave headroom above that. */
export const REQUEST_TIMEOUT_MS = 20000;

/**
 * Asks the server to fetch fresh news for the area and returns how many rows it
 * inserted plus any new local alerts. Never throws: any error, malformed payload
 * or timeout is `{ inserted: 0, alerts: [] }`, so the cached feed is simply left as it is. Coordinates are deliberately not sent.
 */
export interface AreaNewsResult {
  inserted: number;
  alerts  : NewsAlert[];
}

const NO_NEWS: AreaNewsResult = { inserted: 0, alerts: [] };

export async function requestAreaNews(area: AreaRef): Promise<AreaNewsResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), REQUEST_TIMEOUT_MS);
    });
    const call = supabase.functions
      .invoke('fetch-area-news', {
        body: { stateCode: area.stateCode, lgaCode: area.lgaCode },
      })
      .then((r) => r as { data: unknown; error: unknown });

    const res = await Promise.race([call, timeout]);
    if (!res) {
      console.warn('[feed] fetch-area-news timed out');
      return NO_NEWS;
    }
    if (res.error) {
      console.warn('[feed] fetch-area-news failed', res.error);
      return NO_NEWS;
    }
    const data = res.data as { inserted?: unknown; alerts?: unknown } | null;
    const inserted = data?.inserted;
    if (typeof inserted !== 'number' || !Number.isFinite(inserted)) return NO_NEWS;
    return { inserted, alerts: parseAlerts(data?.alerts) };
  } catch (e) {
    console.warn('[feed] fetch-area-news threw', e);
    return NO_NEWS;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Resuming the app refreshes the feed at most once per minute. */
export const RESUME_REFRESH_MIN_MS = 60_000;

/** True when a resume should refresh: nothing fetched yet, or the last refresh began 60 s+ ago. */
export function shouldRefreshOnResume(lastStartedAt: number | null, now: number): boolean {
  return lastStartedAt === null || now - lastStartedAt >= RESUME_REFRESH_MIN_MS;
}
