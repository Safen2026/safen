import { XMLParser } from "fast-xml-parser";

export interface ParsedItem {
  title: string;
  url: string;
  summary: string;
  publishedAt: string | null;
  /** Publisher, from Google News `<source>`; null for ordinary outlet feeds. */
  sourceName: string | null;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

const NAMED_ENTITIES: Record<string, string> = {
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  apos: "'",
  nbsp: " ",
  lt: "<",
  gt: ">",
  quot: '"',
};

/** Invalid code points and lone surrogates (which Postgres json rejects) stay as raw text. */
function fromCodePoint(code: number, raw: string): string {
  const valid = Number.isInteger(code) && code > 0 && code <= 0x10ffff &&
    !(code >= 0xd800 && code <= 0xdfff);
  return valid ? String.fromCodePoint(code) : raw;
}

/** Strips tags and decodes entities. `&amp;` goes last so "&amp;#8217;" stays "&#8217;". */
export function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (raw, dec) => fromCodePoint(Number(dec), raw))
    .replace(/&#x([0-9a-f]+);/gi, (raw, hex) => fromCodePoint(parseInt(hex, 16), raw))
    .replace(/&([a-z]+);/gi, (raw, name) => NAMED_ENTITIES[name.toLowerCase()] ?? raw)
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** A feed that omits a date must yield null — never Date.now(), which would
 *  brand a week-old story as breaking news in a safety feed. */
function toIso(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

// deno-lint-ignore no-explicit-any
function readSourceName(it: any): string | null {
  const src = it?.source;
  const raw = typeof src === "string" ? src : src?.["#text"];
  if (raw === undefined || raw === null) return null;
  const name = stripHtml(String(raw));
  return name === "" ? null : name;
}

export function parseFeed(xml: string): ParsedItem[] {
  // deno-lint-ignore no-explicit-any
  let doc: Record<string, any>;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  if (!doc || typeof doc !== "object") return [];

  const rssItems = asArray(doc?.rss?.channel?.item);
  const atomEntries = asArray(doc?.feed?.entry);

  const out: ParsedItem[] = [];

  for (const it of rssItems) {
    const url = typeof it?.link === "string" ? it.link.trim() : "";
    if (!url) continue;
    const sourceName = readSourceName(it);
    let title = stripHtml(String(it?.title ?? ""));
    if (sourceName && title.endsWith(` - ${sourceName}`)) {
      title = title.slice(0, -(sourceName.length + 3)).trim();
    }
    out.push({
      title,
      url,
      // Google's description is just the title re-wrapped in a link.
      summary: sourceName ? "" : stripHtml(String(it?.description ?? "")),
      publishedAt: toIso(it?.pubDate),
      sourceName,
    });
  }

  for (const e of atomEntries) {
    const link = e?.link;
    const url = (Array.isArray(link) ? link[0]?.["@_href"] : link?.["@_href"]) ??
      (typeof link === "string" ? link : "");
    if (!url) continue;
    out.push({
      title: stripHtml(String(e?.title ?? "")),
      url: String(url).trim(),
      summary: stripHtml(String(e?.summary ?? e?.content ?? "")),
      publishedAt: toIso(e?.updated ?? e?.published),
      sourceName: null,
    });
  }

  return out;
}
