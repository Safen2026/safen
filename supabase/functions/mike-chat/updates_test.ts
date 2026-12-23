import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AreaInfo, loadUpdates, POSITION_MAX_AGE_MS, shapeUpdates, type UpdateRow,
} from "./updates.ts";

const NOW = new Date("2026-12-21T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let n = 0;
function news(over: Partial<UpdateRow> = {}): UpdateRow {
  n++;
  return {
    kind: "news", id: `n${n}`, headline: `Headline ${n}`, summary: "Summary", category: "security",
    severity: "caution", occurred_at: ago(DAY), state_code: "LA", lga_code: null, is_national: false,
    source_label: "Punch", source_url: "https://example.com/a", ...over,
  };
}
function community(over: Partial<UpdateRow> = {}): UpdateRow {
  n++;
  return {
    kind: "community", id: `c${n}`, headline: "Fire reported nearby",
    summary: "Reported by a Safen user under 1 km from you", category: "fire", severity: "info",
    occurred_at: ago(3600_000), state_code: null, lga_code: null, is_national: false,
    source_label: "Unverified · 1 report", source_url: null, ...over,
  };
}
const nat = (over: Partial<UpdateRow> = {}) => news({ is_national: true, state_code: "FC", ...over });
const AREA: AreaInfo = {
  stateCode: "LA", lgaCode: "LA-IKJ", areaUpdatedAt: "2026-12-20T00:00:00Z",
  lat: 6.52, lng: 3.37, positionUpdatedAt: "2026-12-21T10:00:00Z",
};
const NO_AREA: AreaInfo = {
  stateCode: null, lgaCode: null, areaUpdatedAt: null, lat: null, lng: null, positionUpdatedAt: null,
};

// ── shapeUpdates ─────────────────────────────────────────────────────────────

const ids = (items: { id: string }[]) => items.map((i) => i.id);

Deno.test("news older than 7 days is removed, exactly 7 days is kept", () => {
  const r = shapeUpdates([
    news({ id: "old", occurred_at: ago(7 * DAY + 1000) }),
    news({ id: "edge", occurred_at: ago(7 * DAY) }),
  ], AREA, NOW);
  assertEquals(ids(r.local), ["edge"]);
});

Deno.test("invalid dates and items more than an hour in the future are dropped", () => {
  const r = shapeUpdates([
    news({ id: "bad", occurred_at: "not a date" }),
    news({ id: "future", occurred_at: new Date(NOW.getTime() + 2 * 3600_000).toISOString() }),
    news({ id: "soon", occurred_at: new Date(NOW.getTime() + 30 * 60_000).toISOString() }),
    community({ id: "cbad", occurred_at: "" }),
  ], AREA, NOW);
  assertEquals(ids(r.local), ["soon"]);
});

Deno.test("nearby and LGA items share the top rank, then state, newest first; caps are 5 and 3", () => {
  const r = shapeUpdates([
    news({ id: "state-new", occurred_at: ago(1 * 3600_000) }),
    news({ id: "lga-old", lga_code: "LA-IKJ", occurred_at: ago(5 * DAY) }),
    community({ id: "nearby-mid", occurred_at: ago(2 * DAY) }),
    news({ id: "lga-new", lga_code: "LA-IKJ", occurred_at: ago(2 * 3600_000) }),
    news({ id: "state-x", occurred_at: ago(3 * 3600_000) }),
    news({ id: "state-y", occurred_at: ago(4 * 3600_000) }),
  ], AREA, NOW);
  assertEquals(ids(r.local), ["lga-new", "nearby-mid", "lga-old", "state-new", "state-x"]);
  assertEquals(r.local.map((i) => i.scope), ["lga", "nearby", "lga", "state", "state"]);
  const many = [1, 2, 3, 4, 5].map((i) => nat({ id: `nat${i}`, occurred_at: ago(i * 3600_000) }));
  assertEquals(ids(shapeUpdates(many, AREA, NOW).national), ["nat1", "nat2", "nat3"]);
});

Deno.test("an older nearby item beats a newer state item", () => {
  const r = shapeUpdates([
    news({ id: "state", occurred_at: ago(60_000) }),
    community({ id: "nearby", occurred_at: ago(2 * DAY) }),
  ], AREA, NOW);
  assertEquals(ids(r.local), ["nearby", "state"]);
});

Deno.test("a national item carrying another state's code is national", () => {
  const r = shapeUpdates([nat({ id: "n", state_code: "FC" })], AREA, NOW);
  assertEquals(r.local, []);
  assertEquals(r.national.map((i) => [i.id, i.scope]), [["n", "national"]]);
});

Deno.test("a national item in the user's own state is local state news, not national", () => {
  const r = shapeUpdates([nat({ id: "n", state_code: "LA" })], AREA, NOW);
  assertEquals(r.local.map((i) => [i.id, i.scope]), [["n", "state"]]);
  assertEquals(r.national, []);
});

Deno.test("with no known state only national news remains", () => {
  const r = shapeUpdates([
    news({ id: "lagos" }), nat({ id: "nat" }),
  ], NO_AREA, NOW);
  assertEquals(r.local, []);
  assertEquals(ids(r.national), ["nat"]);
});

Deno.test("non-national news from another state is removed", () => {
  assertEquals(shapeUpdates([news({ state_code: "FC" })], AREA, NOW).local, []);
});

Deno.test("known state with no LGA still counts state news as local", () => {
  const r = shapeUpdates([news({ id: "s", lga_code: "LA-IKJ" })], { ...AREA, lgaCode: null }, NOW);
  assertEquals(r.local.map((i) => [i.id, i.scope]), [["s", "state"]]);
});

Deno.test("duplicate ids are returned once", () => {
  const a = news({ id: "dup", lga_code: "LA-IKJ" });
  const r = shapeUpdates([a, { ...a }, nat({ id: "d2" }), nat({ id: "d2" })], AREA, NOW);
  assertEquals(ids(r.local), ["dup"]);
  assertEquals(ids(r.national), ["d2"]);
});

Deno.test("community rows are nearby, keep source_label, and ignore the 7-day news rule", () => {
  const r = shapeUpdates([
    community({ id: "c1", source_label: "Confirmed by 6 reports", occurred_at: ago(20 * DAY) }),
  ], AREA, NOW);
  assertEquals(r.local.map((i) => [i.scope, i.kind, i.source_label]), [["nearby", "community", "Confirmed by 6 reports"]]);
});

Deno.test("phone numbers in a community report become [number removed]; other numbers stay", () => {
  const r = shapeUpdates([
    community({
      id: "c1", headline: "Robbery at the junction, call 0803 123 4567",
      summary: "Ring +2348031234567 or 199 for help. 3 people hurt, 2 km away",
    }),
  ], AREA, NOW);
  assertEquals(r.local[0].headline, "Robbery at the junction, call [number removed]");
  assertEquals(r.local[0].summary, "Ring [number removed] or [number removed] for help. 3 people hurt, 2 km away");
});

Deno.test("news text is left as the newsroom wrote it", () => {
  const r = shapeUpdates([news({ id: "n1", summary: "Police: call 0803 123 4567" })], AREA, NOW);
  assertEquals(r.local[0].summary, "Police: call 0803 123 4567");
});

Deno.test("source_url keeps only https links with a host", () => {
  const r = shapeUpdates([
    news({ id: "a", source_url: "https://example.com/x" }),
    news({ id: "b", source_url: "http://example.com/x" }),
    news({ id: "c", source_url: "javascript:alert(1)" }),
    news({ id: "e", source_url: "https://" }),
    news({ id: "f", source_url: "https:///x" }),
  ], AREA, NOW);
  assertEquals(Object.fromEntries(r.local.map((i) => [i.id, i.source_url])), {
    a: "https://example.com/x", b: null, c: null, e: null, f: null,
  });
});

Deno.test("output carries no coordinates or raw columns", () => {
  const r = shapeUpdates([news(), community()], AREA, NOW);
  const json = JSON.stringify(r);
  assert(!/lat|lng|coarse|score|advice|deep_link|is_national|6\.52|3\.37/.test(json), json);
  for (const i of r.local) {
    assertEquals(Object.keys(i).sort(), [
      "category", "headline", "id", "kind", "occurred_at", "scope", "severity",
      "source_label", "source_url", "summary",
    ]);
  }
  assertEquals(Object.keys(r).sort(), [
    "areaKnown", "local", "national", "nearbySearched", "newsAreaUpdatedAt", "positionUpdatedAt",
  ]);
});

Deno.test("areaKnown needs a state or a fresh position; a stale position is not usable", () => {
  assertEquals(shapeUpdates([], NO_AREA, NOW).areaKnown, false);
  assertEquals(shapeUpdates([], { ...NO_AREA, stateCode: "LA" }, NOW).areaKnown, true);
  const pos = { ...NO_AREA, lat: 6.5, lng: 3.3 };
  assertEquals(shapeUpdates([], { ...pos, positionUpdatedAt: ago(DAY - 1000) }, NOW).areaKnown, true);
  assertEquals(shapeUpdates([], { ...pos, positionUpdatedAt: ago(DAY + 1000) }, NOW).areaKnown, false);
  assertEquals(shapeUpdates([], { ...pos, positionUpdatedAt: "garbage" }, NOW).areaKnown, false);
  assertEquals(shapeUpdates([], { ...pos, positionUpdatedAt: null }, NOW).areaKnown, false);
  assertEquals(POSITION_MAX_AGE_MS, DAY);
  const r = shapeUpdates([], AREA, NOW);
  assertEquals(r.newsAreaUpdatedAt, AREA.areaUpdatedAt);
  assertEquals(r.positionUpdatedAt, AREA.positionUpdatedAt);
});

// ── loadUpdates ──────────────────────────────────────────────────────────────

type Reply = { data: unknown; error: { message: string } | null };
type Call = { table?: string; ops: [string, ...unknown[]][]; rpc?: [string, unknown] };
const ok = (data: unknown): Reply => ({ data, error: null });
const SECRET = { message: "boom user-1 LA 6.52 3.37" };

interface Opts {
  profile?: Reply; presence?: Reply; community?: Reply; failNews?: "lga" | "state" | "national";
  newsRows?: { lga?: unknown[]; state?: unknown[]; national?: unknown[] };
}
function fakeClient(opts: Opts) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "is", "gte", "lte", "order", "limit"]) {
        q[op] = (...a: unknown[]) => { call.ops.push([op, ...a]); return q; };
      }
      const kind = () => {
        const eqs = call.ops.filter((o) => o[0] === "eq");
        if (eqs.some((o) => o[1] === "lga_code")) return "lga";
        if (eqs.some((o) => o[1] === "state_code")) return "state";
        return "national";
      };
      q.maybeSingle = () => Promise.resolve(
        (table === "profiles" ? opts.profile : opts.presence) ?? ok(null),
      );
      q.then = (res: (r: Reply) => unknown, rej: (e: unknown) => unknown) => {
        const k = kind();
        const r = opts.failNews === k
          ? { data: null, error: SECRET }
          : ok(opts.newsRows?.[k] ?? []);
        return Promise.resolve(r).then(res, rej);
      };
      return q;
    },
    rpc(name: string, args: unknown) {
      calls.push({ ops: [], rpc: [name, args] });
      return Promise.resolve(opts.community ?? ok([]));
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const PROFILE = ok({ last_state_code: "LA", last_lga_code: "LA-IKJ", area_updated_at: "2026-12-20T00:00:00Z" });
const PRESENCE = (updated = ago(3600_000)) => ok({ coarse_lat: 6.52, coarse_lng: 3.37, updated_at: updated });
const newsCalls = (calls: Call[]) => calls.filter((c) => c.table === "news_items");

Deno.test("loadUpdates runs the exact filters of each news query and the community rpc", async () => {
  const { client, calls } = fakeClient({ profile: PROFILE, presence: PRESENCE() });
  await loadUpdates(client, "user-1", NOW);
  assertEquals(calls[0].ops, [["select", "last_state_code,last_lga_code,area_updated_at"], ["eq", "id", "user-1"]]);
  assertEquals(calls[1].ops, [["select", "coarse_lat,coarse_lng,updated_at"], ["eq", "user_id", "user-1"]]);
  const since = new Date(NOW.getTime() - 7 * DAY).toISOString();
  const until = new Date(NOW.getTime() + 3600_000).toISOString();
  const base = (eq: [string, unknown]): Call["ops"] => [
    ["select", "id,headline,summary,category,severity,published_at,state_code,lga_code,is_national,source_name,source_url"],
    ["is", "unpublished_at", null], ["gte", "published_at", since], ["lte", "published_at", until],
    ["eq", ...eq], ["order", "published_at", { ascending: false }], ["limit", 10],
  ];
  const nc = newsCalls(calls);
  assertEquals(nc.map((c) => c.ops), [
    base(["lga_code", "LA-IKJ"]), base(["state_code", "LA"]), base(["is_national", true]),
  ]);
  assert(!JSON.stringify(nc).includes("lat") && !JSON.stringify(nc).includes("lng"));
  assertEquals(calls.find((c) => c.rpc)?.rpc, ["get_area_community_items", {
    p_lat: 6.52, p_lng: 3.37, p_limit: 10, p_before: null,
  }]);
  assertEquals(calls.some((c) => c.rpc?.[0] === "get_area_feed"), false);
});

Deno.test("nearbySearched is true exactly when the community query ran", async () => {
  const cases: [Opts, boolean][] = [
    [{ profile: PROFILE, presence: PRESENCE() }, true], // searched and empty is still searched
    [{ presence: PRESENCE() }, true],
    [{ profile: PROFILE }, false], // the area is known, but there is no position
    [{ profile: PROFILE, presence: PRESENCE(ago(DAY + 1000)) }, false],
    [{}, false],
  ];
  for (const [opts, expected] of cases) {
    const { client, calls } = fakeClient(opts);
    assertEquals((await loadUpdates(client, "user-1", NOW)).nearbySearched, expected);
    assertEquals(calls.some((c) => c.rpc), expected);
  }
});

Deno.test("loadUpdates merges, maps and de-duplicates rows from all queries", async () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, headline: "h", summary: "s", category: "security", severity: "caution",
    published_at: ago(DAY), state_code: "LA", lga_code: null, is_national: false,
    source_name: "Punch", source_url: "https://example.com/a", ...over,
  });
  const { client } = fakeClient({
    profile: PROFILE, presence: PRESENCE(),
    newsRows: {
      lga: [row("a", { lga_code: "LA-IKJ" })], state: [row("a", { lga_code: "LA-IKJ" }), row("b")],
      national: [row("c", { state_code: "FC", is_national: true })],
    },
    community: ok([{ ...community({ id: "k" }), occurred_at: ago(3600_000), lat: null, lng: null }]),
  });
  const r = await loadUpdates(client, "user-1", NOW);
  assertEquals(ids(r.local), ["k", "a", "b"]);
  assertEquals(ids(r.national), ["c"]);
  assertEquals(r.local.find((i) => i.id === "a")?.source_label, "Punch");
  assertEquals(r.areaKnown, true);
});

Deno.test("loadUpdates skips the community call without a position and the LGA/state queries without an area", async () => {
  const { client, calls } = fakeClient({});
  const r = await loadUpdates(client, "user-1", NOW);
  assertEquals(calls.some((c) => c.rpc), false);
  assertEquals(newsCalls(calls).length, 1);
  assertEquals(newsCalls(calls)[0].ops.some((o) => o[0] === "eq" && o[1] === "is_national"), true);
  assertEquals(r.areaKnown, false);
});

Deno.test("loadUpdates ignores a position older than 24 hours but still reports its time", async () => {
  const old = ago(DAY + 1000);
  const { client, calls } = fakeClient({ presence: PRESENCE(old) });
  const r = await loadUpdates(client, "user-1", NOW);
  assertEquals(calls.some((c) => c.rpc), false);
  assertEquals(r.areaKnown, false);
  assertEquals(r.positionUpdatedAt, old);
  const bad = fakeClient({ presence: PRESENCE("nonsense") });
  await loadUpdates(bad.client, "user-1", NOW);
  assertEquals(bad.calls.some((c) => c.rpc), false);
});

Deno.test("loadUpdates throws a short error with no user id or area when any query fails", async () => {
  const cases: Opts[] = [
    { profile: { data: null, error: SECRET } }, { presence: { data: null, error: SECRET } },
    { profile: PROFILE, presence: PRESENCE(), failNews: "lga" },
    { profile: PROFILE, presence: PRESENCE(), failNews: "state" },
    { profile: PROFILE, presence: PRESENCE(), failNews: "national" },
    { profile: PROFILE, presence: PRESENCE(), community: { data: null, error: SECRET } },
  ];
  for (const opts of cases) {
    const { client } = fakeClient(opts);
    const err = await assertRejects(() => loadUpdates(client, "user-1", NOW), Error);
    assert(!/user-1|LA|6\.52|3\.37|boom/.test(err.message), err.message);
  }
});
