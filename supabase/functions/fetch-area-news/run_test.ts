import { assert, assertEquals } from "jsr:@std/assert@1";
import type { GazetteerTables } from "../_shared/gazetteer.ts";
import type { NewsItemInsert } from "./build.ts";
import {
  AREA_FETCH_TTL_SECONDS,
  cachedLoader,
  GAZETTEER_TTL_MS,
  runAreaFetch,
  type RunDeps,
} from "./run.ts";

const tables: GazetteerTables = {
  states: [
    { code: "LA", name: "Lagos" },
    { code: "KN", name: "Kano" },
  ],
  lgas: [
    { code: "LA-ikeja", state_code: "LA", name: "Ikeja" },
    { code: "LA-eti-osa", state_code: "LA", name: "Eti-Osa" },
    { code: "KN-fagge", state_code: "KN", name: "Fagge" },
  ],
  aliases: [],
};

const NOW = new Date("2026-11-30T12:00:00Z");

const rss = (title: string, url = "https://example.com/a") =>
  `<?xml version="1.0"?><rss><channel><item><title>${title}</title><link>${url}</link>` +
  `<description></description><pubDate>Sun, 29 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;

interface Fake {
  deps: RunDeps;
  claims: string[];
  fetched: string[];
  upserts: NewsItemInsert[][];
  successes: string[];
  failures: { id: string; failuresSoFar: number }[];
  ttls: number[];
  recentCalls: { stateCodes: string[]; sinceIso: string }[];
}

function fake(over: Partial<RunDeps> = {}, claimResult = true): Fake {
  const f: Fake = {
    claims: [],
    fetched: [],
    upserts: [],
    successes: [],
    failures: [],
    ttls: [],
    recentCalls: [],
    deps: undefined as unknown as RunDeps,
  };
  f.deps = {
    loadGazetteer: () => Promise.resolve(tables),
    claim: (key, ttl) => {
      f.claims.push(key);
      f.ttls.push(ttl);
      return Promise.resolve(claimResult);
    },
    listOutlets: () => Promise.resolve([]),
    fetchText: (url) => {
      f.fetched.push(url);
      return Promise.resolve(rss("Gunmen kidnap 5 in Ikeja, Lagos"));
    },
    listRecentItems: (stateCodes, sinceIso) => {
      f.recentCalls.push({ stateCodes, sinceIso });
      return Promise.resolve([]);
    },
    upsertItems: (rows) => {
      f.upserts.push(rows);
      return Promise.resolve(rows.map((r, i) => ({
        id: `id-${i}`,
        headline: r.headline,
        severity: r.severity,
        state_code: r.state_code,
        lga_code: r.lga_code,
        published_at: r.published_at,
      })));
    },
    markOutletSuccess: (id) => {
      f.successes.push(id);
      return Promise.resolve();
    },
    markOutletFailure: (id, _e, n) => {
      f.failures.push({ id, failuresSoFar: n });
      return Promise.resolve();
    },
    now: () => NOW,
    ...over,
  };
  return f;
}

const outlet = {
  id: "o1",
  name: "Punch",
  rss_url: "https://punch.example/rss",
  consecutive_failures: 3,
};

Deno.test("lga user claims lga, state and outlets keys", async () => {
  const f = fake();
  await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(f.claims.sort(), ["lga:LA-ikeja", "outlets", "state:LA"]);
  assert(f.ttls.every((t) => t === AREA_FETCH_TTL_SECONDS));
});

Deno.test("no area claims national and outlets", async () => {
  const f = fake();
  await runAreaFetch({}, f.deps);
  assertEquals(f.claims.sort(), ["national", "outlets"]);
});

Deno.test("invalid area codes are ignored", async () => {
  const a = fake();
  await runAreaFetch({ stateCode: "ZZ", lgaCode: "LA-ikeja" }, a.deps);
  assertEquals(a.claims.sort(), ["national", "outlets"]);
  assert(a.fetched.every((u) => !u.includes("ZZ")));

  const b = fake();
  await runAreaFetch({ stateCode: "KN", lgaCode: "LA-ikeja" }, b.deps);
  assertEquals(b.claims.sort(), ["outlets", "state:KN"]);
});

Deno.test("unclaimed keys are not fetched", async () => {
  const f = fake({ listOutlets: () => Promise.resolve([outlet]) }, false);
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(f.fetched.length, 0);
  assertEquals(res, { inserted: 0, ran: [], alerts: [] });
});

Deno.test("google failure does not fail the run", async () => {
  const f = fake({
    listOutlets: () => Promise.resolve([outlet]),
    fetchText: (url) => {
      f.fetched.push(url);
      if (url.includes("news.google.com")) return Promise.reject(new Error("boom"));
      return Promise.resolve(rss("Gunmen kidnap 5 in Ikeja, Lagos"));
    },
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.ran, ["outlets"]);
  assertEquals(res.inserted, 1);
  assertEquals(f.upserts.length, 1);
});

Deno.test("outlet failure increments failures", async () => {
  const f = fake({
    listOutlets: () => Promise.resolve([outlet]),
    fetchText: () => Promise.reject(new Error("down")),
  });
  await runAreaFetch({}, f.deps);
  assertEquals(f.failures, [{ id: "o1", failuresSoFar: 3 }]);
  assertEquals(f.successes, []);
});

Deno.test("duplicate stories across sources are upserted once", async () => {
  const f = fake({ listOutlets: () => Promise.resolve([outlet]) });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(f.upserts.length, 1);
  assertEquals(f.upserts[0].length, 1);
  assertEquals(res.inserted, 1);
  assertEquals(f.successes, ["o1"]);
});

Deno.test("lga placement wins over state placement regardless of claim order", async () => {
  const f = fake({
    // State key resolves first, lga key later.
    claim: async (key) => {
      if (key.startsWith("lga:")) await new Promise((r) => setTimeout(r, 20));
      return key !== "outlets";
    },
    fetchText: () => Promise.resolve(rss("Gunmen attack Eti-Osa and Ikeja, Lagos")),
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.ran, ["lga:LA-ikeja", "state:LA"]);
  assertEquals(f.upserts.length, 1);
  assertEquals(f.upserts[0].length, 1);
  assertEquals(f.upserts[0][0].lga_code, "LA-ikeja");
});

// Ikeja (an LGA) and "quarry" aside, the shared detail is 12 Chinese miners.
const LGA_TITLE = "Gunmen kidnap 12 Chinese miners at Ikeja quarry in Lagos";
const STATE_TITLE = "Gunmen abduct 12 Chinese miners from Ikeja quarry, Lagos";

Deno.test("a candidate similar to a stored story is not upserted", async () => {
  const f = fake({ fetchText: () => Promise.resolve(rss(LGA_TITLE)) });
  f.deps.listRecentItems = (stateCodes, sinceIso) => {
    f.recentCalls.push({ stateCodes, sinceIso });
    return Promise.resolve([
      { headline: STATE_TITLE, state_code: "LA", lga_code: "LA-ikeja", published_at: "2026-11-29T08:00:00Z", category: "kidnapping" },
    ]);
  };
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.inserted, 0);
  assertEquals(f.upserts, []);
  assertEquals(f.recentCalls, [{
    stateCodes: ["LA"],
    sinceIso: new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString(),
  }]);
});

Deno.test("a stored story in another category does not block a candidate", async () => {
  const f = fake({ fetchText: () => Promise.resolve(rss(LGA_TITLE)) });
  f.deps.listRecentItems = () =>
    Promise.resolve([
      { headline: STATE_TITLE, state_code: "LA", lga_code: "LA-ikeja", published_at: "2026-11-29T08:00:00Z", category: "fire" },
    ]);
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.inserted, 1);
});

Deno.test("a stored story in another LGA does not block a candidate", async () => {
  const f = fake({ fetchText: () => Promise.resolve(rss(LGA_TITLE)) });
  f.deps.listRecentItems = () =>
    Promise.resolve([
      { headline: STATE_TITLE, state_code: "LA", lga_code: "LA-eti-osa", published_at: "2026-11-29T08:00:00Z", category: "kidnapping" },
    ]);
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.inserted, 1);
});

Deno.test("similar candidates in one batch: only the higher-precedence one is upserted", async () => {
  const f = fake({
    // State key resolves first; precedence must still favour the lga feed.
    claim: async (key) => {
      if (key.startsWith("lga:")) await new Promise((r) => setTimeout(r, 20));
      return key !== "outlets";
    },
    fetchText: (url) => Promise.resolve(rss(url.includes("Ikeja") ? LGA_TITLE : STATE_TITLE)),
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.ran, ["lga:LA-ikeja", "state:LA"]);
  assertEquals(f.upserts.length, 1);
  assertEquals(f.upserts[0].map((r) => r.headline), [LGA_TITLE]);
  assertEquals(res.inserted, 1);
});

Deno.test("listRecentItems failing still upserts the batch", async () => {
  const f = fake({
    fetchText: () => Promise.resolve(rss(LGA_TITLE)),
    listRecentItems: () => Promise.reject(new Error("db down")),
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(f.upserts.length, 1);
  assertEquals(f.upserts[0].map((r) => r.headline), [LGA_TITLE]);
  assertEquals(res.inserted, 1);
});

const ins = (id: string, lga: string | null, published_at: string, severity = "critical") => ({
  id,
  headline: `Headline ${id}`,
  severity,
  state_code: lga ? lga.split("-")[0] : null,
  lga_code: lga,
  published_at,
});

Deno.test("alerts only for requester lga", async () => {
  const f = fake({
    upsertItems: () =>
      Promise.resolve([
        ins("a", "LA-surulere", "2026-11-30T11:00:00Z"),
        ins("b", "LA-ikeja", "2026-11-30T10:00:00Z"),
        ins("c", "LA-ikeja", "2026-11-30T11:30:00Z", "warning"),
        ins("d", "LA-ikeja", "2026-11-30T11:45:00Z", "info"),
      ]),
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.inserted, 4);
  assertEquals(res.alerts, [
    { id: "c", headline: "Headline c", severity: "warning" },
    { id: "b", headline: "Headline b", severity: "critical" },
  ]);
});

Deno.test("stale insert is not an alert", async () => {
  const f = fake({
    upsertItems: () => Promise.resolve([ins("old", "LA-ikeja", "2026-11-30T05:59:00Z")]),
  });
  const res = await runAreaFetch({ stateCode: "LA", lgaCode: "LA-ikeja" }, f.deps);
  assertEquals(res.inserted, 1);
  assertEquals(res.alerts, []);
});

Deno.test("no lga requester gets no alerts", async () => {
  const f = fake({
    upsertItems: () => Promise.resolve([ins("a", "LA-ikeja", "2026-11-30T11:00:00Z")]),
  });
  const res = await runAreaFetch({ stateCode: "LA" }, f.deps);
  assertEquals(res.inserted, 1);
  assertEquals(res.alerts, []);
});

Deno.test("cachedLoader reuses the same object within the TTL and reloads after", async () => {
  let clock = 0;
  let loads = 0;
  const load = cachedLoader(() => {
    loads++;
    return Promise.resolve({ ...tables });
  }, GAZETTEER_TTL_MS, () => clock);

  const first = await load();
  clock = GAZETTEER_TTL_MS - 1;
  const second = await load();
  assertEquals(loads, 1);
  assert(first === second, "same object within TTL");

  clock = GAZETTEER_TTL_MS;
  const third = await load();
  assertEquals(loads, 2);
  assert(third !== first, "fresh object after TTL");
  assertEquals(GAZETTEER_TTL_MS, 6 * 60 * 60 * 1000);
});

Deno.test("cachedLoader does not cache a failed load", async () => {
  let loads = 0;
  const load = cachedLoader(() => {
    loads++;
    return loads === 1 ? Promise.reject(new Error("db down")) : Promise.resolve(tables);
  }, GAZETTEER_TTL_MS, () => 0);
  let threw = false;
  try {
    await load();
  } catch {
    threw = true;
  }
  assert(threw);
  assert((await load()) === tables);
  assertEquals(loads, 2);
});
