import type { GazetteerTables } from "../_shared/gazetteer.ts";
import { parseFeed } from "../_shared/rss.ts";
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

export interface RunDeps {
  loadGazetteer(): Promise<GazetteerTables>;
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  listOutlets(): Promise<OutletRow[]>;
  fetchText(url: string): Promise<string>;
  upsertItems(rows: NewsItemInsert[]): Promise<number>;
  markOutletSuccess(id: string): Promise<void>;
  markOutletFailure(id: string, err: string, failuresSoFar: number): Promise<void>;
  now(): Date;
}

export interface RunResult {
  inserted: number;
  ran: string[];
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

  const rows = [...byKey.values()];
  const inserted = rows.length ? await deps.upsertItems(rows) : 0;
  return { inserted, ran };
}
