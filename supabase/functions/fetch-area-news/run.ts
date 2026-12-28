import { type GazetteerTables, placeStopWords } from "../_shared/gazetteer.ts";
import { isPushworthy } from "../_shared/newsAlert.ts";
import { parseFeed } from "../_shared/rss.ts";
import { isSameStory, type StoryKey } from "../_shared/similar.ts";
import {
  areaQuery,
  type BuildContext,
  buildNewsItem,
  googleNewsUrl,
  type NewsItemInsert,
} from "./build.ts";

export const AREA_FETCH_TTL_SECONDS = 900;
export const MAX_CONSECUTIVE_FAILURES = 48;
export const GAZETTEER_TTL_MS = 6 * 60 * 60 * 1000;
/** How far back stored stories are loaded for the near-duplicate check. */
export const RECENT_ITEMS_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Wraps a loader so a warm isolate reuses the same result object for `ttlMs`.
 * Reusing the object lets the gazetteer's WeakMap compile cache hit across
 * requests. A failed load is not cached.
 */
export function cachedLoader<T>(
  load: () => Promise<T>,
  ttlMs: number,
  nowMs: () => number = Date.now,
): () => Promise<T> {
  let cached: { value: T; at: number } | null = null;
  return async () => {
    if (cached && nowMs() - cached.at < ttlMs) return cached.value;
    const value = await load();
    cached = { value, at: nowMs() };
    return value;
  };
}

export interface OutletRow {
  id: string;
  name: string;
  rss_url: string;
  consecutive_failures: number;
}

export interface InsertedItem {
  id: string;
  headline: string;
  severity: string;
  state_code: string | null;
  lga_code: string | null;
  published_at: string;
}

export interface RunDeps {
  loadGazetteer(): Promise<GazetteerTables>;
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  listOutlets(): Promise<OutletRow[]>;
  fetchText(url: string): Promise<string>;
  /** Stored stories for near-duplicate checks: these states, published since `sinceIso`. */
  listRecentItems(
    stateCodes: string[],
    sinceIso: string,
  ): Promise<
    {
      headline: string;
      state_code: string;
      lga_code: string | null;
      published_at: string;
      category: string;
    }[]
  >;
  upsertItems(rows: NewsItemInsert[]): Promise<InsertedItem[]>;
  markOutletSuccess(id: string): Promise<void>;
  markOutletFailure(id: string, err: string, failuresSoFar: number): Promise<void>;
  now(): Date;
}

export interface RunResult {
  inserted: number;
  ran: string[];
  /** Newly inserted pushworthy stories in the requester's LGA, newest first. */
  alerts: { id: string; headline: string; severity: string }[];
}

async function buildAll(
  xml: string,
  ctx: BuildContext,
  tables: GazetteerTables,
): Promise<NewsItemInsert[]> {
  const rows: NewsItemInsert[] = [];
  for (const item of parseFeed(xml)) {
    const row = await buildNewsItem(item, ctx, tables);
    if (row) rows.push(row);
  }
  return rows;
}

/**
 * Outlets word the same incident differently, so exact dedup keys let it
 * through many times. Drop a row that reads as the same story as a stored one
 * or as an earlier row in this batch (rows arrive in precedence order).
 */
async function dropNearDuplicates(
  rows: NewsItemInsert[],
  deps: RunDeps,
  tables: GazetteerTables,
): Promise<NewsItemInsert[]> {
  if (!rows.length) return rows;
  const toKey = (
    r: {
      headline: string;
      state_code: string | null;
      lga_code: string | null;
      published_at: string;
      category: string;
    },
  ): StoryKey => ({
    title: r.headline,
    state_code: r.state_code,
    lga_code: r.lga_code,
    published_at: r.published_at,
    category: r.category,
  });
  // Shared place names say where, not what happened.
  const places = placeStopWords(tables);

  let stored: StoryKey[] = [];
  const states = [...new Set(rows.map((r) => r.state_code).filter((s): s is string => !!s))];
  if (states.length) {
    const since = new Date(deps.now().getTime() - RECENT_ITEMS_DAYS * DAY_MS).toISOString();
    try {
      stored = (await deps.listRecentItems(states, since)).map(toKey);
    } catch (err) {
      // The check is a nicety; never lose a batch over it.
      console.error("fetch-area-news: listRecentItems failed, skipping stored-item check:", err);
    }
  }

  const kept: NewsItemInsert[] = [];
  const keptKeys: StoryKey[] = [];
  for (const row of rows) {
    const key = toKey(row);
    const same = (other: StoryKey) => isSameStory(key, other, places);
    if (stored.some(same) || keptKeys.some(same)) continue;
    kept.push(row);
    keptKeys.push(key);
  }
  return kept;
}

export async function runAreaFetch(
  input: { stateCode?: unknown; lgaCode?: unknown },
  deps: RunDeps,
): Promise<RunResult> {
  const tables = await deps.loadGazetteer();

  const state = typeof input.stateCode === "string"
    ? tables.states.find((s) => s.code === input.stateCode) ?? null
    : null;
  const lga = state && typeof input.lgaCode === "string"
    ? tables.lgas.find((l) => l.code === input.lgaCode && l.state_code === state.code) ?? null
    : null;

  const area = {
    stateName: state?.name ?? null,
    lgaName: lga?.name ?? null,
    stateCode: state?.code ?? null,
  };
  const areaKey = lga ? `lga:${lga.code}` : state ? `state:${state.code}` : "national";
  // An LGA user also refreshes the wider state feed.
  const keys = lga ? [areaKey, `state:${state!.code}`, "outlets"] : [areaKey, "outlets"];

  const claimed: string[] = [];
  await Promise.all(keys.map(async (key) => {
    if (await deps.claim(key, AREA_FETCH_TTL_SECONDS)) claimed.push(key);
  }));

  const baseCtx = {
    areaStateCode: state?.code ?? null,
    areaLgaCode: lga?.code ?? null,
    now: deps.now(),
  };

  async function googleJob(key: string): Promise<NewsItemInsert[]> {
    // The state key searches the whole state even for an LGA user.
    const scoped = key.startsWith("lga:") ? area : { ...area, lgaName: null };
    const xml = await deps.fetchText(googleNewsUrl(areaQuery(scoped)));
    const ctx: BuildContext = {
      ...baseCtx,
      areaLgaCode: key.startsWith("lga:") ? baseCtx.areaLgaCode : null,
      origin: "google",
      outletName: null,
    };
    return buildAll(xml, ctx, tables);
  }

  async function outletsJob(): Promise<NewsItemInsert[]> {
    const outlets = await deps.listOutlets();
    const perOutlet = await Promise.all(outlets.map(async (o) => {
      try {
        const xml = await deps.fetchText(o.rss_url);
        const rows = await buildAll(
          xml,
          { ...baseCtx, origin: "outlet", outletName: o.name },
          tables,
        );
        await deps.markOutletSuccess(o.id);
        return rows;
      } catch (err) {
        await deps.markOutletFailure(o.id, String(err), o.consecutive_failures).catch(() => {});
        return [];
      }
    }));
    return perOutlet.flat();
  }

  const settled = await Promise.allSettled(
    claimed.map((key) => key === "outlets" ? outletsJob() : googleJob(key)),
  );

  const done: { key: string; rows: NewsItemInsert[] }[] = [];
  settled.forEach((res, i) => {
    if (res.status === "rejected") {
      console.error(`fetch-area-news: ${claimed[i]} failed:`, res.reason);
      return;
    }
    done.push({ key: claimed[i], rows: res.value });
  });

  // Claim resolution order is arbitrary. Merge most specific first (lga, then
  // state/national, then outlets) so the first row per dedup_key is the best placed.
  const rank = (key: string) => key.startsWith("lga:") ? 0 : key === "outlets" ? 2 : 1;
  done.sort((a, b) => rank(a.key) - rank(b.key));

  const ran = done.map((d) => d.key);
  const byKey = new Map<string, NewsItemInsert>();
  for (const d of done) {
    for (const row of d.rows) if (!byKey.has(row.dedup_key)) byKey.set(row.dedup_key, row);
  }

  const rows = await dropNearDuplicates([...byKey.values()], deps, tables);
  const insertedRows = rows.length ? await deps.upsertItems(rows) : [];
  const now = deps.now();
  const alerts = lga
    ? insertedRows
      .filter((r) => r.lga_code === lga.code && isPushworthy(r, now))
      .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
      .map(({ id, headline, severity }) => ({ id, headline, severity }))
    : [];
  return { inserted: insertedRows.length, ran, alerts };
}
