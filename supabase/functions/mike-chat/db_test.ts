import { assert, assertEquals } from "jsr:@std/assert@1";
import { requestDeps } from "./db.ts";
import { chat } from "./index.ts";

const URL = "http://fake.local";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface Seen { url: string; method: string; auth: string | null }
interface Fake {
  seen: Seen[];
  fetch: typeof fetch;
}
/** A fake network. `tokens` maps a token to the user it belongs to; any other token is invalid. */
function fake(opts: {
  tokens?: Record<string, string>; authStatus?: number; authThrows?: boolean;
  model?: string | "hang"; anthropic?: () => Response;
} = {}): Fake {
  const seen: Seen[] = [];
  const f = (input: Request | URL | string, init?: RequestInit): Promise<Response> => {
    const req = new Request(input as string, init);
    const url = req.url;
    seen.push({ url, method: req.method, auth: req.headers.get("authorization") });
    if (url.includes("/auth/v1/user")) {
      if (opts.authThrows) return Promise.reject(new TypeError("fetch failed"));
      if (opts.authStatus) return Promise.resolve(jsonRes({ msg: "down" }, opts.authStatus));
      const token = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
      const id = opts.tokens?.[token];
      if (!id) return Promise.resolve(jsonRes({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }, 401));
      return Promise.resolve(jsonRes({
        id, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {},
        created_at: "2026-01-01T00:00:00Z",
      }));
    }
    if (url.includes("/rest/v1/app_settings")) {
      if (opts.model === "hang") return new Promise<Response>(() => {});
      return Promise.resolve(jsonRes([{ mike_model: opts.model ?? "claude-haiku-5-5" }]));
    }
    if (url.includes("/rpc/mike_access_for")) return Promise.resolve(jsonRes(true));
    if (url.includes("/rpc/claim_mike_message")) {
      return Promise.resolve(jsonRes([{ allowed: true, remaining: 7, usage_id: "row-1" }]));
    }
    if (url.includes("api.anthropic.com")) {
      return Promise.resolve(opts.anthropic ? opts.anthropic() : jsonRes({
        id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5",
        content: [{ type: "text", text: JSON.stringify({
          text: "Hi.", immediate_danger: false, guidance_topic: null, wants_updates: false, actions: [],
        }) }],
        stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 3 },
      }));
    }
    return Promise.resolve(jsonRes([])); // every other read is empty
  };
  return { seen, fetch: f as typeof fetch };
}

const config = (f: Fake, anthropicKey: string | null = "test-key") => ({
  url: URL, anonKey: "anon", serviceKey: "service", anthropicKey, fetch: f.fetch,
});
const MSGS = [{ role: "user" as const, content: "hello" }];

Deno.test("a valid token gives the user id; a bad token is invalid", async () => {
  const f = fake({ tokens: { good: "user-1" } });
  const d = requestDeps(config(f));
  assertEquals(await d.verifyUser("good"), { ok: true, userId: "user-1" });
  assertEquals(await d.verifyUser("bad"), { ok: false, reason: "invalid" });
});

Deno.test("an auth outage (5xx or no network) is unavailable, not a bad token", async () => {
  const d500 = requestDeps(config(fake({ authStatus: 500 })));
  assertEquals(await d500.verifyUser("x"), { ok: false, reason: "unavailable" });
  const dNet = requestDeps(config(fake({ authThrows: true })));
  assertEquals(await dNet.verifyUser("x"), { ok: false, reason: "unavailable" });
});

Deno.test("two simultaneous requests from one user each use their own token", async () => {
  const f = fake({ tokens: { t1: "user-1", t2: "user-1" } });
  const d = requestDeps(config(f));
  const [a, b] = await Promise.all([d.verifyUser("t1"), d.verifyUser("t2")]);
  assertEquals(a, { ok: true, userId: "user-1" });
  assertEquals(b, { ok: true, userId: "user-1" });
  const one = d.forUser("user-1", "t1");
  const two = d.forUser("user-1", "t2");
  f.seen.length = 0;
  await Promise.all([one.updates().catch(() => {}), two.updates().catch(() => {})]);
  const rest = f.seen.filter((s) => s.url.includes("/rest/v1/"));
  assert(rest.length > 0);
  assert(rest.every((s) => s.auth === "Bearer t1" || s.auth === "Bearer t2"));
  assert(rest.some((s) => s.auth === "Bearer t1"));
  assert(rest.some((s) => s.auth === "Bearer t2"));
  assert(!rest.some((s) => s.auth === "Bearer undefined"));
});

Deno.test("requests from two users keep their own tokens, and updates never use the service key", async () => {
  const f = fake({ tokens: { ta: "user-a", tb: "user-b" } });
  const d = requestDeps(config(f));
  await Promise.all([d.verifyUser("ta"), d.verifyUser("tb")]);
  const a = d.forUser("user-a", "ta");
  const b = d.forUser("user-b", "tb");
  f.seen.length = 0;
  await Promise.all([a.updates().catch(() => {}), b.updates().catch(() => {})]);
  const auths = new Set(f.seen.filter((s) => s.url.includes("/rest/v1/")).map((s) => s.auth));
  assertEquals(auths, new Set(["Bearer ta", "Bearer tb"]));
});

Deno.test("access and claim use the service role with the verified user id", async () => {
  const f = fake({ tokens: { t: "user-1" } });
  const d = requestDeps(config(f)).forUser("user-1", "t");
  assertEquals(await d.hasAccess(), true);
  assertEquals(await d.claim(), { allowed: true, remaining: 7, usageId: "row-1" });
  const rpcs = f.seen.filter((s) => s.url.includes("/rpc/"));
  assertEquals(rpcs.length, 2);
  assert(rpcs.every((s) => s.auth === "Bearer service"));
});

Deno.test("finish updates only the mike-chat usage row", async () => {
  const f = fake();
  const d = requestDeps(config(f)).forUser("user-1", "t");
  await d.finish("row-1", "ok", { input: 3, output: 2 }, 120);
  const patch = f.seen.find((s) => s.method === "PATCH")!;
  assert(patch.url.includes("ai_usage_log"));
  assert(patch.url.includes("id=eq.row-1"));
  assert(patch.url.includes("function_name=eq.mike-chat"));
});

Deno.test("the model setting is read once per request, however many calls are made", async () => {
  const f = fake();
  const d = requestDeps(config(f)).forUser("user-1", "t");
  const signal = new AbortController().signal;
  assertEquals((await d.ask(MSGS, signal)).ok, true);
  assertEquals((await d.ask(MSGS, signal)).ok, true);
  assertEquals(f.seen.filter((s) => s.url.includes("/rest/v1/app_settings")).length, 1);
});

Deno.test("a hanging model-setting read ends at the signal, with no model call and no tokens", async () => {
  const f = fake({ model: "hang" });
  const d = requestDeps(config(f)).forUser("user-1", "t");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 50);
  const t = Date.now();
  const out = await d.ask(MSGS, ctl.signal);
  clearTimeout(timer);
  assert(Date.now() - t < 500);
  assertEquals(out.ok, false);
  assertEquals(out.error, "http");
  assertEquals(out.usage, { input: 0, output: 0 });
  assert(!f.seen.some((s) => s.url.includes("api.anthropic.com")));
});

Deno.test("no API key, or a model outside the allowed list, makes no model call", async () => {
  const noKey = fake();
  const a = await requestDeps(config(noKey, null)).forUser("u", "t").ask(MSGS, new AbortController().signal);
  assertEquals([a.ok, a.error], [false, "http"]);
  assert(!noKey.seen.some((s) => s.url.includes("api.anthropic.com")));

  const badModel = fake({ model: "gpt-4" });
  const b = await requestDeps(config(badModel)).forUser("u", "t").ask(MSGS, new AbortController().signal);
  assertEquals([b.ok, b.error], [false, "http"]);
  assert(!badModel.seen.some((s) => s.url.includes("api.anthropic.com")));
});

Deno.test("a working call returns the model's raw reply and tokens", async () => {
  await sleep(0);
  const f = fake();
  const out = await requestDeps(config(f)).forUser("u", "t").ask(MSGS, new AbortController().signal);
  assertEquals(out.ok, true);
  assertEquals(out.usage, { input: 5, output: 3 });
});

Deno.test("a stalled model-setting read is never recorded as failed, however the timers fall (40 repeats)", async () => {
  const outcomes: string[] = [];
  for (let i = 0; i < 40; i++) {
    const f = fake({ model: "hang" });
    const real = requestDeps(config(f)).forUser("user-1", "t");
    const deps = {
      ...real,
      hasAccess: () => Promise.resolve(true),
      claim: () => Promise.resolve({ allowed: true, remaining: 5, usageId: "row" }),
      finish: (_id: string, outcome: string) => { outcomes.push(outcome); return Promise.resolve(); },
    };
    const out = await chat([{ role: "user", text: "hi" }], deps, 25);
    assertEquals(out.status, "unavailable");
  }
  assertEquals(outcomes.length, 40);
  assertEquals(new Set(outcomes), new Set(["unavailable"]));
  assert(!outcomes.includes("failed"));
});
