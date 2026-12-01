import { type GazetteerTables, matchPlaces, type ResolvedLocation } from "../_shared/gazetteer.ts";
import { type Category, classifyByKeywords, type Severity } from "../_shared/keywords.ts";
import type { ParsedItem } from "../_shared/rss.ts";

export const MAX_AGE_DAYS = 3;
export const SUMMARY_MAX_CHARS = 280;
export const SEARCH_TERMS = [
  "kidnap",
  "gunmen",
  "robbery",
  "bandits",
  "attack",
  "fire",
  "flood",
  "protest",
  "police",
  "accident",
  "explosion",
  "cult",
];

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 60 * 60 * 1000; // tolerate feed clock skew up to 1 hour
const LAGOS_OFFSET_MS = 60 * 60 * 1000; // UTC+1, no DST

export function googleNewsUrl(query: string): string {
  const q = encodeURIComponent(`${query} when:${MAX_AGE_DAYS}d`);
  return `https://news.google.com/rss/search?q=${q}&hl=en-NG&gl=NG&ceid=NG:en`;
}

export function areaQuery(
  area: { stateName: string | null; lgaName: string | null; stateCode: string | null },
): string {
  const terms = `(${SEARCH_TERMS.join(" OR ")})`;
  if (!area.stateName) return `Nigeria ${terms}`;
  const statePlace = area.stateCode === "FC" ? "Abuja" : `${area.stateName} State`;
  if (area.lgaName) return `"${area.lgaName}" ${statePlace} ${terms}`;
  return `${statePlace} ${terms}`;
}

function normaliseTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function lagosDate(publishedAt: string): string {
  return new Date(new Date(publishedAt).getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** Same story on different outlets/Google shares a key: normalised title + Lagos day. */
export async function dedupKey(title: string, publishedAt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${normaliseTitle(title)}|${lagosDate(publishedAt)}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface BuildContext {
  origin: "google" | "outlet";
  areaStateCode: string | null;
  areaLgaCode: string | null;
  outletName: string | null;
  now: Date;
}

export interface NewsItemInsert {
  dedup_key: string;
  headline: string;
  summary: string;
  advice: null;
  category: Category;
  severity: Severity;
  confidence: null;
  state_code: string | null;
  lga_code: string | null;
  is_national: boolean;
  published_at: string;
  source_name: string;
  source_url: string;
}

function truncateSummary(summary: string): string {
  if (summary.length <= SUMMARY_MAX_CHARS) return summary;
  const cut = summary.slice(0, SUMMARY_MAX_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.\-]+$/, "")}…`;
}

export async function buildNewsItem(
  item: ParsedItem,
  ctx: BuildContext,
  tables: GazetteerTables,
): Promise<NewsItemInsert | null> {
  if (!item.publishedAt) return null;
  const publishedMs = new Date(item.publishedAt).getTime();
  if (Number.isNaN(publishedMs)) return null;
  if (ctx.now.getTime() - publishedMs > MAX_AGE_DAYS * DAY_MS) return null;
  if (publishedMs - ctx.now.getTime() > MAX_FUTURE_MS) return null;

  const text = `${item.title} ${item.summary}`;
  const classified = classifyByKeywords(text);
  if (!classified) return null;

  // Outlet feeds are fetched under a global claim, so the requester's state
  // must never steer where an outlet story lands.
  const contextState = ctx.origin === "outlet" ? null : ctx.areaStateCode;
  const places = matchPlaces(text, tables, contextState);
  let place: ResolvedLocation | null;
  if (ctx.origin === "google") {
    // The query was area-scoped, so prefer the area, then fall back to it.
    place = (ctx.areaLgaCode ? places.find((p) => p.lga_code === ctx.areaLgaCode) : undefined) ??
      (ctx.areaStateCode ? places.find((p) => p.state_code === ctx.areaStateCode) : undefined) ??
      places[0] ??
      (ctx.areaStateCode ? { state_code: ctx.areaStateCode, lga_code: null } : null);
    // An unplaced national row would be visible only to users with no state,
    // yet would take the dedup key from located users. Drop it.
    if (!place) return null;
  } else {
    place = places[0] ?? null;
    if (!place) return null;
  }

  const sourceName = item.sourceName ?? ctx.outletName ?? "Google News";
  const summary = item.summary ? truncateSummary(item.summary) : `Reported by ${sourceName}.`;

  return {
    dedup_key: await dedupKey(item.title, item.publishedAt),
    headline: item.title,
    summary,
    advice: null,
    category: classified.category,
    severity: classified.severity,
    confidence: null,
    state_code: place?.state_code ?? null,
    lga_code: place?.lga_code ?? null,
    is_national: places.length > 2,
    published_at: item.publishedAt,
    source_name: sourceName,
    source_url: item.url,
  };
}
