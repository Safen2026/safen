// Real safety updates for Mike. When a user asks what is happening near them, the
// server attaches items from Safen's own feed; the model never writes items itself.
// loadUpdates must use the USER's client: community items depend on auth.uid().
// Nothing here may return or log coordinates, a user id or a reporter's identity.

import type { SupabaseClient } from "@supabase/supabase-js";
import { scrubNumbers, typedNumbers } from "./phoneNumbers.ts";

/**
 * One feed item as shapeUpdates reads it. News comes from news_items (published_at, source_name
 * and source_url renamed here); community items come from get_area_community_items. No
 * coordinates, advice or score are carried.
 */
export interface UpdateRow {
  kind: "news" | "community";
  id: string;
  headline: string;
  summary: string;
  category: string;
  severity: string;
  occurred_at: string;
  state_code: string | null;
  lga_code: string | null;
  is_national: boolean;
  source_label: string;
  source_url: string | null;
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
  /** False when there was no recent position, so nearby community reports were never looked for. */
  nearbySearched: boolean;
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
/** A saved position older than this (or with an invalid time) is not used to look for nearby items. */
export const POSITION_MAX_AGE_MS = 24 * 3600 * 1000;
const MAX_LOCAL = 5;
const MAX_NATIONAL = 3;
const PER_QUERY_LIMIT = 10;
const NEWS_COLUMNS =
  "id,headline,summary,category,severity,published_at,state_code,lga_code,is_national,source_name,source_url";

/** Nobody typed any number, so every phone number and emergency code is marked. */
const NO_TYPED_NUMBERS = typedNumbers("");

/** A community report is a user's own words: a number in it may be anyone's, so it is not passed on. */
const withoutNumbers = (text: string) => scrubNumbers(text, NO_TYPED_NUMBERS, "mark");

function httpsOnly(link: string | null): string | null {
  return link !== null && /^https:\/\/[^\/\s]/i.test(link) ? link : null;
}

function hasFreshPosition(area: AreaInfo, now: Date): boolean {
  if (area.lat === null || area.lng === null || area.positionUpdatedAt === null) return false;
  const at = Date.parse(area.positionUpdatedAt);
  return !Number.isNaN(at) && now.getTime() - at <= POSITION_MAX_AGE_MS && at - now.getTime() <= FUTURE_SLACK_MS;
}

export function shapeUpdates(rows: UpdateRow[], area: AreaInfo, now: Date): UpdatesResult {
  type Ranked = { item: UpdateItem; at: number; rank: number };
  const local: Ranked[] = [];
  const national: Ranked[] = [];
  const seen = new Set<string>();

  for (const r of rows) {
    if (seen.has(r.id)) continue;
    const at = Date.parse(r.occurred_at);
    if (Number.isNaN(at) || at > now.getTime() + FUTURE_SLACK_MS) continue;

    let scope: UpdateItem["scope"];
    if (r.kind === "community") {
      scope = "nearby";
    } else {
      if (now.getTime() - at > NEWS_MAX_AGE_MS) continue;
      if (area.lgaCode !== null && r.lga_code === area.lgaCode) scope = "lga";
      else if (area.stateCode !== null && r.state_code === area.stateCode) scope = "state";
      else if (r.is_national) scope = "national";
      else continue;
    }
    seen.add(r.id);

    const community = r.kind === "community";
    const item: UpdateItem = {
      id: r.id, kind: r.kind,
      headline: community ? withoutNumbers(r.headline) : r.headline,
      summary: community ? withoutNumbers(r.summary) : r.summary,
      category: r.category,
      severity: r.severity, occurred_at: r.occurred_at, source_label: r.source_label,
      source_url: r.kind === "news" ? httpsOnly(r.source_url) : null, scope,
    };
    (scope === "national" ? national : local).push({ item, at, rank: scope === "state" ? 1 : 0 });
  }

  const nearbySearched = hasFreshPosition(area, now); // the same test loadUpdates uses to run that query
  const byRank = (a: Ranked, b: Ranked) => a.rank - b.rank || b.at - a.at;
  return {
    local: local.sort(byRank).slice(0, MAX_LOCAL).map((x) => x.item),
    national: national.sort(byRank).slice(0, MAX_NATIONAL).map((x) => x.item),
    areaKnown: area.stateCode !== null || nearbySearched,
    nearbySearched,
    newsAreaUpdatedAt: area.areaUpdatedAt,
    positionUpdatedAt: area.positionUpdatedAt,
  };
}

interface NewsRow {
  id: string; headline: string; summary: string; category: string; severity: string;
  published_at: string; state_code: string | null; lga_code: string | null; is_national: boolean;
  source_name: string; source_url: string | null;
}
interface CommunityRow {
  id: string; headline: string; summary: string; category: string; severity: string;
  occurred_at: string; source_label: string;
}

/**
 * Reads the user’s area, then the newest news for their LGA, their state and the nation, plus nearby
 * community items when a recent position exists. Uses the USER’s client only: community items depend
 * on auth.uid(). Throws a short Error on any failed query; the message never names the user,
 * area or position.
 */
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

  const area: AreaInfo = {
    stateCode: p?.last_state_code ?? null,
    lgaCode: p?.last_lga_code ?? null,
    areaUpdatedAt: p?.area_updated_at ?? null,
    lat: loc?.coarse_lat ?? null,
    lng: loc?.coarse_lng ?? null,
    positionUpdatedAt: loc?.updated_at ?? null,
  };
  const usePosition = hasFreshPosition(area, now);

  const since = new Date(now.getTime() - NEWS_MAX_AGE_MS).toISOString();
  const until = new Date(now.getTime() + FUTURE_SLACK_MS).toISOString();
  const newsQuery = (column: string, value: string | boolean) =>
    userDb.from("news_items").select(NEWS_COLUMNS)
      .is("unpublished_at", null).gte("published_at", since).lte("published_at", until)
      .eq(column, value).order("published_at", { ascending: false }).limit(PER_QUERY_LIMIT);

  const noRows = Promise.resolve({ data: [], error: null });
  const [byLga, byState, national, nearby] = await Promise.all([
    area.lgaCode !== null ? newsQuery("lga_code", area.lgaCode) : noRows,
    area.stateCode !== null ? newsQuery("state_code", area.stateCode) : noRows,
    newsQuery("is_national", true),
    usePosition
      ? userDb.rpc("get_area_community_items", {
        p_lat: area.lat, p_lng: area.lng, p_limit: PER_QUERY_LIMIT, p_before: null,
      })
      : noRows,
  ]);
  if (byLga.error || byState.error || national.error) throw new Error("updates: could not read the news");
  if (nearby.error) throw new Error("updates: could not read nearby reports");

  const rows: UpdateRow[] = [];
  for (const n of [byLga.data, byState.data, national.data] as (NewsRow[] | null)[]) {
    for (const r of n ?? []) {
      rows.push({
        kind: "news", id: r.id, headline: r.headline, summary: r.summary, category: r.category,
        severity: r.severity, occurred_at: r.published_at, state_code: r.state_code,
        lga_code: r.lga_code, is_national: r.is_national === true, source_label: r.source_name,
        source_url: r.source_url,
      });
    }
  }
  for (const r of (nearby.data ?? []) as CommunityRow[]) {
    rows.push({
      kind: "community", id: r.id, headline: r.headline, summary: r.summary, category: r.category,
      severity: r.severity, occurred_at: r.occurred_at, state_code: null, lga_code: null,
      is_national: false, source_label: r.source_label, source_url: null,
    });
  }

  return shapeUpdates(rows, usePosition ? area : { ...area, lat: null, lng: null }, now);
}
