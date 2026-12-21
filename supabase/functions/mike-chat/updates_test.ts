import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type AreaInfo, type FeedRow, loadUpdates, shapeUpdates } from "./updates.ts";

const NOW = new Date("2026-12-21T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let n = 0;
function news(over: Partial<FeedRow> = {}): FeedRow {
  n++;
  return {
    kind: "news", id: `n${n}`, headline: `Headline ${n}`, summary: "Summary", advice: null,
    category: "security", severity: "caution", occurred_at: ago(DAY), state_code: "LA",
    lga_code: null, lat: null, lng: null, source_label: "Punch", deep_link: "https://example.com/a",
    score: 1, ...over,
  };
}
function community(over: Partial<FeedRow> = {}): FeedRow {
  n++;
  return {
    kind: "community", id: `c${n}`, headline: "Fire reported nearby",
    summary: "Reported by a Safen user under 1 km from you", advice: null, category: "fire",
    severity: "info", occurred_at: ago(3600_000), state_code: null, lga_code: null, lat: 6.52,
    lng: 3.37, source_label: "Unverified · 1 report", deep_link: null, score: 1, ...over,
  };
}
const AREA: AreaInfo = {
  stateCode: "LA", lgaCode: "LA-IKJ", areaUpdatedAt: "2026-12-20T00:00:00Z",
  lat: 6.52, lng: 3.37, positionUpdatedAt: "2026-12-21T10:00:00Z",
};
const NO_AREA: AreaInfo = {
  stateCode: null, lgaCode: null, areaUpdatedAt: null, lat: null, lng: null, positionUpdatedAt: null,
};

// ── shapeUpdates ─────────────────────────────────────────────────────────────

Deno.test("news older than 7 days is removed, exactly 7 days is kept", () => {
  const r = shapeUpdates([
    news({ id: "old", occurred_at: ago(7 * DAY + 1000) }),
    news({ id: "edge", occurred_at: ago(7 * DAY) }),
  ], AREA, NOW);
  assertEquals(r.local.map((i) => i.id), ["edge"]);
});

Deno.test("invalid dates and items more than an hour in the future are dropped", () => {
  const r = shapeUpdates([
    news({ id: "bad", occurred_at: "not a date" }),
    news({ id: "future", occurred_at: new Date(NOW.getTime() + 2 * 3600_000).toISOString() }),
    news({ id: "soon", occurred_at: new Date(NOW.getTime() + 30 * 60_000).toISOString() }),
    community({ id: "cbad", occurred_at: "" }),
  ], AREA, NOW);
  assertEquals(r.local.map((i) => i.id), ["soon"]);
});

Deno.test("LGA match comes before state match, then newest first; caps are 5 and 3", () => {
  const rows = [
    news({ id: "state-new", occurred_at: ago(1 * 3600_000) }),
    news({ id: "lga-old", lga_code: "LA-IKJ", occurred_at: ago(5 * DAY) }),
    news({ id: "state-old", occurred_at: ago(2 * DAY) }),
    news({ id: "lga-new", lga_code: "LA-IKJ", occurred_at: ago(2 * 3600_000) }),
    ...[1, 2, 3, 4].map((i) => news({ id: `extra${i}`, occurred_at: ago((3 + i) * DAY / 2) })),
  ];
  const r = shapeUpdates(rows, AREA, NOW);
  assertEquals(r.local.length, 5);
  assertEquals(r.local.slice(0, 3).map((i) => i.id), ["lga-new", "lga-old", "state-new"]);
  assertEquals(r.local[0].scope, "lga");
  assertEquals(r.local[2].scope, "state");
  const nat = [1, 2, 3, 4, 5].map((i) => news({ id: `nat${i}`, state_code: null, occurred_at: ago(i * 3600_000) }));
  const r2 = shapeUpdates(nat, AREA, NOW);
  assertEquals(r2.national.map((i) => i.id), ["nat1", "nat2", "nat3"]);
  assertEquals(r2.national[0].scope, "national");
});

Deno.test("news from another state is removed; unknown state keeps only national", () => {
  const rows = [
    news({ id: "abuja", state_code: "FC" }),
    news({ id: "lagos" }),
    news({ id: "nat", state_code: null }),
  ];
  assertEquals(shapeUpdates(rows, AREA, NOW).local.map((i) => i.id), ["lagos"]);
  const r = shapeUpdates(rows, NO_AREA, NOW);
  assertEquals(r.local, []);
  assertEquals(r.national.map((i) => i.id), ["nat"]);
});

Deno.test("known state with no LGA still counts state news as local", () => {
  const r = shapeUpdates([news({ id: "s", lga_code: "LA-IKJ" })], { ...AREA, lgaCode: null }, NOW);
  assertEquals(r.local.map((i) => [i.id, i.scope]), [["s", "state"]]);
});

Deno.test("community rows are nearby, keep source_label, and ignore the 7-day news rule", () => {
  const r = shapeUpdates([
    community({ id: "c1", source_label: "Confirmed by 6 reports", occurred_at: ago(20 * DAY) }),
  ], AREA, NOW);
  assertEquals(r.local.length, 1);
  assertEquals(r.local[0].scope, "nearby");
  assertEquals(r.local[0].kind, "community");
  assertEquals(r.local[0].source_label, "Confirmed by 6 reports");
});

Deno.test("source_url keeps only https links", () => {
  const r = shapeUpdates([
    news({ id: "a", deep_link: "https://example.com/x" }),
    news({ id: "b", deep_link: "http://example.com/x" }),
    news({ id: "c", deep_link: "javascript:alert(1)" }),
    news({ id: "d", deep_link: null }),
  ], AREA, NOW);
  assertEquals(Object.fromEntries(r.local.map((i) => [i.id, i.source_url])), {
    a: "https://example.com/x", b: null, c: null, d: null,
  });
});

Deno.test("no output carries coordinates, advice, score or other raw columns", () => {
  const r = shapeUpdates([news(), community()], AREA, NOW);
  const json = JSON.stringify(r);
  assert(!/lat|lng|coarse|score|advice|deep_link|6\.52|3\.37/.test(json), json);
  for (const i of r.local) {
    assertEquals(Object.keys(i).sort(), [
      "category", "headline", "id", "kind", "occurred_at", "scope", "severity",
      "source_label", "source_url", "summary",
    ]);
  }
  assertEquals(Object.keys(r).sort(), [
    "areaKnown", "local", "national", "newsAreaUpdatedAt", "positionUpdatedAt",
  ]);
});

Deno.test("areaKnown is true with a state or a position, and the stamps pass through", () => {
  assertEquals(shapeUpdates([], NO_AREA, NOW).areaKnown, false);
  assertEquals(shapeUpdates([], { ...NO_AREA, stateCode: "LA" }, NOW).areaKnown, true);
  assertEquals(shapeUpdates([], { ...NO_AREA, lat: 6.5, lng: 3.3 }, NOW).areaKnown, true);
  const r = shapeUpdates([], AREA, NOW);
  assertEquals(r.newsAreaUpdatedAt, AREA.areaUpdatedAt);
  assertEquals(r.positionUpdatedAt, AREA.positionUpdatedAt);
});

// ── loadUpdates ──────────────────────────────────────────────────────────────

type Reply = { data: unknown; error: { message: string } | null };
function fakeClient(opts: { profile?: Reply; presence?: Reply; rpc?: Reply }) {
  const calls: { table?: string; filter?: [string, unknown]; rpc?: [string, unknown] }[] = [];
  const client = {
    from(table: string) {
      const call: typeof calls[number] = { table };
      calls.push(call);
      const reply = table === "profiles" ? opts.profile : opts.presence;
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => { call.filter = [col, val]; return q; },
        maybeSingle: () => Promise.resolve(reply ?? { data: null, error: null }),
      };
      return q;
    },
    rpc(name: string, args: unknown) {
      calls.push({ rpc: [name, args] });
      return Promise.resolve(opts.rpc ?? { data: [], error: null });
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

Deno.test("loadUpdates reads own rows and calls get_area_feed with p_limit 50", async () => {
  const { client, calls } = fakeClient({
    profile: { data: { last_state_code: "LA", last_lga_code: "LA-IKJ", area_updated_at: "2026-12-20T00:00:00Z" }, error: null },
    presence: { data: { coarse_lat: 6.52, coarse_lng: 3.37, updated_at: "2026-12-21T10:00:00Z" }, error: null },
    rpc: { data: [news({ id: "x" })], error: null },
  });
  const r = await loadUpdates(client, "user-1", NOW);
  assertEquals(calls[0].table, "profiles");
  assertEquals(calls[0].filter, ["id", "user-1"]);
  assertEquals(calls[1].table, "user_presence_locations");
  assertEquals(calls[1].filter, ["user_id", "user-1"]);
  assertEquals(calls[2].rpc, ["get_area_feed", {
    p_state_code: "LA", p_lga_code: "LA-IKJ", p_lat: 6.52, p_lng: 3.37, p_limit: 50, p_before: null,
  }]);
  assertEquals(r.local.map((i) => i.id), ["x"]);
  assertEquals(r.areaKnown, true);
  assertEquals(r.positionUpdatedAt, "2026-12-21T10:00:00Z");
});

Deno.test("loadUpdates treats missing rows as an unknown area and sends null coordinates", async () => {
  const { client, calls } = fakeClient({ rpc: { data: [news({ id: "nat", state_code: null })], error: null } });
  const r = await loadUpdates(client, "user-1", NOW);
  assertEquals(calls[2].rpc, ["get_area_feed", {
    p_state_code: null, p_lga_code: null, p_lat: null, p_lng: null, p_limit: 50, p_before: null,
  }]);
  assertEquals(r.areaKnown, false);
  assertEquals(r.national.map((i) => i.id), ["nat"]);
});

Deno.test("loadUpdates throws a short error with no user id or area when a query fails", async () => {
  const secret = { message: "boom user-1 LA 6.52 3.37" };
  for (const opts of [{ profile: { data: null, error: secret } }, { presence: { data: null, error: secret } }, { rpc: { data: null, error: secret } }]) {
    const { client } = fakeClient(opts);
    const err = await assertRejects(() => loadUpdates(client, "user-1", NOW), Error);
    assert(!/user-1|LA|6\.52|3\.37|boom/.test(err.message), err.message);
  }
});
