// Real safety updates for Mike. When a user asks what is happening near them, the
// server attaches items from Safen's own feed; the model never writes items itself.
// loadUpdates must use the USER's client: community items depend on auth.uid().
// Nothing here may return or log coordinates, a user id or a reporter's identity.

import type { SupabaseClient } from "@supabase/supabase-js";

/** The columns of public.feed_row (see the feed_rpc migration). */
export interface FeedRow {
  kind: "news" | "community";
  id: string;
  headline: string;
  summary: string;
  advice: string | null;
  category: string;
  severity: string;
  occurred_at: string;
  state_code: string | null;
  lga_code: string | null;
  lat: number | null;
  lng: number | null;
  source_label: string;
  deep_link: string | null;
  score: number | null;
}

export interface UpdateItem {
  id: string;
  kind: "news" | "community";
  headline: string;
  summary: string;
  category: string;
  severity: string;
  occurred_at: string;
  source_label: string;
  source_url: string | null;
  scope: "lga" | "state" | "nearby" | "national";
}

export interface UpdatesResult {
  local: UpdateItem[];
  national: UpdateItem[];
  areaKnown: boolean;
  newsAreaUpdatedAt: string | null;
  positionUpdatedAt: string | null;
}

export interface AreaInfo {
  stateCode: string | null;
  lgaCode: string | null;
  areaUpdatedAt: string | null;
  lat: number | null;
  lng: number | null;
  positionUpdatedAt: string | null;
}

/** News older than this is dropped. Community items are already limited to 3 days by get_area_community_items. */
const NEWS_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const FUTURE_SLACK_MS = 3600 * 1000;
const MAX_LOCAL = 5;
const MAX_NATIONAL = 3;
const FEED_LIMIT = 50;

function httpsOnly(link: string | null): string | null {
  return link !== null && /^https:\/\//i.test(link) ? link : null;
}

export function shapeUpdates(rows: FeedRow[], area: AreaInfo, now: Date): UpdatesResult {
  const local: { item: UpdateItem; at: number }[] = [];
  const national: { item: UpdateItem; at: number }[] = [];

  for (const r of rows) {
    const at = Date.parse(r.occurred_at);
    if (Number.isNaN(at) || at > now.getTime() + FUTURE_SLACK_MS) continue;

    let scope: UpdateItem["scope"];
    if (r.kind === "community") {
      scope = "nearby";
    } else {
      if (now.getTime() - at > NEWS_MAX_AGE_MS) continue;
      if (r.state_code === null) scope = "national";
      else if (area.stateCode === null || r.state_code !== area.stateCode) continue;
      else scope = area.lgaCode !== null && r.lga_code === area.lgaCode ? "lga" : "state";
    }

    const item: UpdateItem = {
      id: r.id, kind: r.kind, headline: r.headline, summary: r.summary, category: r.category,
      severity: r.severity, occurred_at: r.occurred_at, source_label: r.source_label,
      source_url: r.kind === "news" ? httpsOnly(r.deep_link) : null, scope,
    };
    (scope === "national" ? national : local).push({ item, at });
  }

  const newestFirst = (a: { at: number }, b: { at: number }) => b.at - a.at;
  const lgaFirst = (a: { item: UpdateItem; at: number }, b: { item: UpdateItem; at: number }) =>
    Number(b.item.scope === "lga") - Number(a.item.scope === "lga") || newestFirst(a, b);

  return {
    local: local.sort(lgaFirst).slice(0, MAX_LOCAL).map((x) => x.item),
    national: national.sort(newestFirst).slice(0, MAX_NATIONAL).map((x) => x.item),
    areaKnown: area.stateCode !== null || (area.lat !== null && area.lng !== null),
    newsAreaUpdatedAt: area.areaUpdatedAt,
    positionUpdatedAt: area.positionUpdatedAt,
  };
}

/** Throws a short Error on a failed query. The message never names the user, area or position. */
export async function loadUpdates(
  userDb: SupabaseClient, userId: string, now: Date,
): Promise<UpdatesResult> {
  const profile = await userDb.from("profiles")
    .select("last_state_code,last_lga_code,area_updated_at").eq("id", userId).maybeSingle();
  if (profile.error) throw new Error("updates: could not read the profile area");

  const presence = await userDb.from("user_presence_locations")
    .select("coarse_lat,coarse_lng,updated_at").eq("user_id", userId).maybeSingle();
  if (presence.error) throw new Error("updates: could not read the position");

  const p = profile.data as
    | { last_state_code: string | null; last_lga_code: string | null; area_updated_at: string | null }
    | null;
  const loc = presence.data as
    | { coarse_lat: number | null; coarse_lng: number | null; updated_at: string | null }
    | null;
  const hasPosition = loc?.coarse_lat != null && loc?.coarse_lng != null;

  const area: AreaInfo = {
    stateCode: p?.last_state_code ?? null,
    lgaCode: p?.last_lga_code ?? null,
    areaUpdatedAt: p?.area_updated_at ?? null,
    lat: hasPosition ? loc!.coarse_lat : null,
    lng: hasPosition ? loc!.coarse_lng : null,
    positionUpdatedAt: hasPosition ? loc!.updated_at ?? null : null,
  };

  const feed = await userDb.rpc("get_area_feed", {
    p_state_code: area.stateCode, p_lga_code: area.lgaCode,
    p_lat: area.lat, p_lng: area.lng, p_limit: FEED_LIMIT, p_before: null,
  });
  if (feed.error) throw new Error("updates: could not read the feed");

  return shapeUpdates((feed.data ?? []) as FeedRow[], area, now);
}
