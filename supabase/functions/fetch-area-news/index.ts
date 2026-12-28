import { createClient } from "@supabase/supabase-js";
import { CRON_SECRET_HEADER, secretMatches } from "../_shared/auth.ts";
import { fetchFeedText } from "../_shared/fetchFeed.ts";
import type { GazetteerTables } from "../_shared/gazetteer.ts";
import {
  cachedLoader,
  GAZETTEER_TTL_MS,
  MAX_CONSECUTIVE_FAILURES,
  type OutletRow,
  runAreaFetch,
  type RunDeps,
} from "./run.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const NEWS_CRON_SECRET = Deno.env.get("NEWS_CRON_SECRET");

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function isAuthorizedCaller(req: Request): Promise<boolean> {
  if (await secretMatches(req.headers.get(CRON_SECRET_HEADER), NEWS_CRON_SECRET)) {
    return true;
  }
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return false;
  const jwt = authHeader.slice(7).trim();
  if (!jwt) return false;
  const { data, error } = await db.auth.getUser(jwt);
  return !error && Boolean(data?.user?.id);
}

// Module scope: a warm isolate reuses the tables, so the compiled matcher is reused too.
const loadGazetteer = cachedLoader(async (): Promise<GazetteerTables> => {
  const [statesRes, lgasRes, aliasRes] = await Promise.all([
    db.from("ng_states").select("code, name"),
    db.from("ng_lgas").select("code, state_code, name"),
    db.from("ng_place_aliases").select("alias_norm, state_code, lga_code"),
  ]);
  const err = statesRes.error ?? lgasRes.error ?? aliasRes.error;
  if (err) throw err;
  return {
    states: statesRes.data ?? [],
    lgas: lgasRes.data ?? [],
    aliases: aliasRes.data ?? [],
  };
}, GAZETTEER_TTL_MS);

Deno.serve(async (req) => {
  if (!(await isAuthorizedCaller(req))) {
    return new Response("unauthorized", { status: 401 });
  }

  let body: { stateCode?: unknown; lgaCode?: unknown };
  try {
    const parsed = await req.json();
    body = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return new Response("invalid json", { status: 400 });
  }

  const deps: RunDeps = {
    loadGazetteer,

    async claim(key, ttlSeconds) {
      const { data, error } = await db.rpc("claim_news_fetch", {
        p_key: key,
        p_ttl_seconds: ttlSeconds,
      });
      if (error) throw error;
      return data === true;
    },

    async listOutlets() {
      const { data, error } = await db
        .from("news_sources")
        .select("id, name, rss_url, consecutive_failures")
        .eq("enabled", true);
      if (error) throw error;
      return (data ?? []) as OutletRow[];
    },

    fetchText: (url) => fetchFeedText(url),

    async listRecentItems(stateCodes, sinceIso) {
      const { data, error } = await db
        .from("news_items")
        .select("headline, state_code, lga_code, published_at, category")
        .in("state_code", stateCodes)
        .gte("published_at", sinceIso)
        .is("unpublished_at", null)
        .order("published_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },

    async upsertItems(rows) {
      const { data, error } = await db
        .from("news_items")
        .upsert(rows, { onConflict: "dedup_key", ignoreDuplicates: true })
        .select("id, headline, severity, state_code, lga_code, published_at");
      if (error) throw error;
      return data ?? [];
    },

    async markOutletSuccess(id) {
      await db.from("news_sources")
        .update({ last_fetched_at: new Date().toISOString(), consecutive_failures: 0 })
        .eq("id", id);
    },

    async markOutletFailure(id, err, failuresSoFar) {
      const next = failuresSoFar + 1;
      await db.from("news_sources")
        .update({ consecutive_failures: next, enabled: next < MAX_CONSECUTIVE_FAILURES })
        .eq("id", id);
      console.error(`fetch-area-news: outlet ${id} failed (${next}): ${err}`);
    },

    now: () => new Date(),
  };

  try {
    const result = await runAreaFetch(body, deps);
    console.log(`fetch-area-news: inserted=${result.inserted} ran=${result.ran.join(",")}`);
    return Response.json(result);
  } catch (err) {
    console.error("fetch-area-news fatal:", err);
    return new Response("fetch failed", { status: 500 });
  }
});
