import { assert, assertEquals } from "jsr:@std/assert@1";
import type { GazetteerTables } from "../_shared/gazetteer.ts";
import type { NewsItemInsert } from "./build.ts";
import { AREA_FETCH_TTL_SECONDS, runAreaFetch, type RunDeps } from "./run.ts";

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
}

function fake(over: Partial<RunDeps> = {}, claimResult = true): Fake {
  const f: Fake = {
    claims: [],
    fetched: [],
    upserts: [],
    successes: [],
    failures: [],
    ttls: [],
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
    upsertItems: (rows) => {
      f.upserts.push(rows);
      return Promise.resolve(rows.length);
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
  assertEquals(res, { inserted: 0, ran: [] });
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
