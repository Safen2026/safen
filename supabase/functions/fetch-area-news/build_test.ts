import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import type { GazetteerTables } from "../_shared/gazetteer.ts";
import type { ParsedItem } from "../_shared/rss.ts";
import {
  areaQuery,
  type BuildContext,
  buildNewsItem,
  dedupKey,
  googleNewsUrl,
  SEARCH_TERMS,
} from "./build.ts";

const tables: GazetteerTables = {
  states: [
    { code: "LA", name: "Lagos" },
    { code: "KN", name: "Kano" },
    { code: "FC", name: "Federal Capital Territory" },
  ],
  lgas: [
    { code: "LA-ikeja", state_code: "LA", name: "Ikeja" },
    { code: "LA-eti-osa", state_code: "LA", name: "Eti-Osa" },
    { code: "KN-fagge", state_code: "KN", name: "Fagge" },
  ],
  aliases: [],
};

const now = new Date("2026-11-30T12:00:00Z");

const item = (over: Partial<ParsedItem> = {}): ParsedItem => ({
  title: "Gunmen kidnap 5 in Ikeja",
  url: "https://example.com/a",
  summary: "",
  publishedAt: "2026-11-29T10:00:00Z",
  sourceName: "Punch Newspapers",
  ...over,
});

const ctx = (over: Partial<BuildContext> = {}): BuildContext => ({
  origin: "google",
  areaStateCode: "LA",
  areaLgaCode: "LA-ikeja",
  outletName: null,
  now,
  ...over,
});

Deno.test("google item in the queried LGA is placed at the LGA", async () => {
  const row = await buildNewsItem(item(), ctx(), tables);
  assertEquals(row?.state_code, "LA");
  assertEquals(row?.lga_code, "LA-ikeja");
  assertEquals(row?.is_national, false);
  assertEquals(row?.advice, null);
  assertEquals(row?.confidence, null);
  assertEquals(row?.source_url, "https://example.com/a");
});

Deno.test("google item with no place text falls back to the queried state, lga null", async () => {
  const row = await buildNewsItem(
    item({ title: "Gunmen kidnap 5 travellers" }),
    ctx({ areaLgaCode: null }),
    tables,
  );
  assertEquals(row?.state_code, "LA");
  assertEquals(row?.lga_code, null);
});

Deno.test("national google item with no place text is dropped", async () => {
  // A null-state row is visible only to users with no state, yet would take the
  // dedup key and hide the same story from located users.
  const row = await buildNewsItem(
    item({ title: "Gunmen kidnap 5 travellers" }),
    ctx({ areaStateCode: null, areaLgaCode: null }),
    tables,
  );
  assertEquals(row, null);
});

Deno.test("national google item naming Kano is placed at KN", async () => {
  const row = await buildNewsItem(
    item({ title: "Gunmen kidnap 5 travellers in Kano" }),
    ctx({ areaStateCode: null, areaLgaCode: null }),
    tables,
  );
  assertEquals(row?.state_code, "KN");
  assertEquals(row?.lga_code, null);
});

// Surulere is an LGA in both Lagos and Oyo.
const surulereTables: GazetteerTables = {
  states: [...tables.states, { code: "OY", name: "Oyo" }],
  lgas: [
    ...tables.lgas,
    { code: "LA-surulere", state_code: "LA", name: "Surulere" },
    { code: "OY-surulere", state_code: "OY", name: "Surulere" },
  ],
  aliases: [],
};

Deno.test("outlet item ignores the requester's state when placing", async () => {
  // The outlets claim is global, so the requester's area must not decide placement.
  const row = await buildNewsItem(
    item({ title: "Cult clash in Surulere" }),
    ctx({ origin: "outlet", outletName: "Punch", areaStateCode: "OY", areaLgaCode: null }),
    surulereTables,
  );
  assertEquals(row, null);
});

Deno.test("google item still uses the area state to place a bare LGA name", async () => {
  // Control for the outlet test above: same text, area-scoped query.
  const row = await buildNewsItem(
    item({ title: "Cult clash in Surulere" }),
    ctx({ areaStateCode: "OY", areaLgaCode: null }),
    surulereTables,
  );
  assertEquals(row?.state_code, "OY");
  assertEquals(row?.lga_code, "OY-surulere");
});

Deno.test("outlet item with no place is dropped", async () => {
  const row = await buildNewsItem(
    item({ title: "Gunmen kidnap 5 travellers" }),
    ctx({ origin: "outlet", outletName: "Punch" }),
    tables,
  );
  assertEquals(row, null);
});

Deno.test("item without a date is dropped", async () => {
  assertEquals(await buildNewsItem(item({ publishedAt: null }), ctx(), tables), null);
});

Deno.test("item dated 59 minutes ahead of now is kept", async () => {
  const row = await buildNewsItem(item({ publishedAt: "2026-11-30T12:59:00Z" }), ctx(), tables);
  assertEquals(row?.published_at, "2026-11-30T12:59:00Z");
});

Deno.test("item dated 61 minutes ahead of now is dropped", async () => {
  const row = await buildNewsItem(item({ publishedAt: "2026-11-30T13:01:00Z" }), ctx(), tables);
  assertEquals(row, null);
});

Deno.test("item 4 days old is dropped", async () => {
  const row = await buildNewsItem(item({ publishedAt: "2026-11-26T11:00:00Z" }), ctx(), tables);
  assertEquals(row, null);
});

Deno.test("non-safety headline is dropped", async () => {
  const row = await buildNewsItem(item({ title: "Lagos market celebrates new year" }), ctx(), tables);
  assertEquals(row, null);
});

Deno.test('empty summary becomes "Reported by Punch Newspapers."', async () => {
  const row = await buildNewsItem(item(), ctx(), tables);
  assertEquals(row?.summary, "Reported by Punch Newspapers.");
  assertEquals(row?.source_name, "Punch Newspapers");
});

Deno.test("source name falls back to outlet name then Google News", async () => {
  const a = await buildNewsItem(item({ sourceName: null }), ctx({ outletName: "Vanguard" }), tables);
  assertEquals(a?.source_name, "Vanguard");
  const b = await buildNewsItem(item({ sourceName: null }), ctx(), tables);
  assertEquals(b?.source_name, "Google News");
});

Deno.test("long summary is cut on a word boundary with an ellipsis", async () => {
  const summary = "word ".repeat(100).trim();
  const row = await buildNewsItem(item({ summary }), ctx(), tables);
  assertEquals(row!.summary.endsWith("word…"), true);
  assertEquals(row!.summary.length <= 281, true);
});

Deno.test("more than two places marks the item national", async () => {
  const row = await buildNewsItem(
    item({ title: "Gunmen attack in Lagos, Kano and Abuja" }),
    ctx({ origin: "outlet", areaStateCode: null, areaLgaCode: null }),
    tables,
  );
  assertEquals(row?.is_national, true);
});

Deno.test("same story from outlet and google yields same dedupKey", async () => {
  const t = "2026-11-29T10:00:00Z";
  assertEquals(
    await dedupKey("Gunmen kidnap 5 in Ikeja", t),
    await dedupKey("Gunmen Kidnap 5 in Ikeja!", t),
  );
  assertEquals((await dedupKey("x", t)).length, 64);
});

Deno.test("dedupKey uses the Lagos calendar day", async () => {
  // 23:30Z is already the next day in Lagos (UTC+1).
  assertNotEquals(
    await dedupKey("Story", "2026-11-29T22:30:00Z"),
    await dedupKey("Story", "2026-11-29T23:30:00Z"),
  );
});

Deno.test("googleNewsUrl encodes the query with a 3 day window", () => {
  assertEquals(
    googleNewsUrl("Lagos State (fire)"),
    "https://news.google.com/rss/search?q=" + encodeURIComponent("Lagos State (fire) when:3d") +
      "&hl=en-NG&gl=NG&ceid=NG:en",
  );
});

const terms = SEARCH_TERMS.join(" OR ");

Deno.test("areaQuery with LGA and state", () => {
  assertEquals(
    areaQuery({ stateName: "Lagos", lgaName: "Ikeja", stateCode: "LA" }),
    `"Ikeja" Lagos State (${terms})`,
  );
});

Deno.test("areaQuery with state only", () => {
  assertEquals(
    areaQuery({ stateName: "Kano", lgaName: null, stateCode: "KN" }),
    `Kano State (${terms})`,
  );
});

Deno.test("areaQuery uses Abuja for FC", () => {
  assertEquals(
    areaQuery({ stateName: "Federal Capital Territory", lgaName: null, stateCode: "FC" }),
    `Abuja (${terms})`,
  );
});

Deno.test("areaQuery with no area queries Nigeria", () => {
  assertEquals(
    areaQuery({ stateName: null, lgaName: null, stateCode: null }),
    `Nigeria (${terms})`,
  );
});
