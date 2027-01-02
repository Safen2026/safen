import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { chat, type ChatDeps, handleRequest, type RequestDeps } from "./index.ts";
import type { MikeAction } from "./contract.ts";
import type { ProviderResult } from "./provider.ts";
import type { UpdatesResult } from "./updates.ts";

type ChatMsgs = { role: "user" | "assistant"; text: string }[];
const ask1: ChatMsgs = [{ role: "user", text: "wetin dey happen for my area" }];

const reply = (over: Record<string, unknown> = {}): ProviderResult => ({
  ok: true,
  raw: JSON.stringify({
    text: "Hello.", immediate_danger: false, guidance_topic: null, wants_updates: false, actions: [],
    ...over,
  }),
  usage: { input: 10, output: 5 },
});
const failed = (error: ProviderResult["error"], input = 0): ProviderResult => ({
  ok: false, raw: "", error, usage: { input, output: 0 },
});
const never = <T>() => new Promise<T>(() => {});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const UPDATES: UpdatesResult = {
  local: [], national: [], areaKnown: true, nearbySearched: true,
  newsAreaUpdatedAt: null, positionUpdatedAt: null,
};
const CARDS: MikeAction[] = [{ type: "show_helpline", state_code: null }, { type: "show_sos" }];

interface Log {
  asks: { messages: { role: string; content: unknown }[]; signal: AbortSignal }[];
  finish: [string, string, { input: number; output: number }, number][];
  updatesCalls: number;
  claims: number;
}
function deps(replies: (ProviderResult | (() => Promise<ProviderResult>))[], over: Partial<ChatDeps> = {}) {
  const log: Log = { asks: [], finish: [], updatesCalls: 0, claims: 0 };
  const d: ChatDeps = {
    hasAccess: () => Promise.resolve(true),
    claim: () => { log.claims++; return Promise.resolve({ allowed: true, remaining: 39, usageId: "u1" }); },
    ask: (messages, signal, started) => {
      started?.(); // the real dependency says so just before it calls the model
      log.asks.push({ messages: messages as never, signal });
      const next = replies.shift();
      if (!next) throw new Error("unexpected model call");
      return typeof next === "function" ? next() : Promise.resolve(next);
    },
    updates: () => { log.updatesCalls++; return Promise.resolve(UPDATES); },
    finish: (...args) => { log.finish.push(args); return Promise.resolve(); },
    ...over,
  };
  return { d, log };
}

Deno.test("no access gives disabled, with no claim and no model call", async () => {
  const { d, log } = deps([]);
  d.hasAccess = () => Promise.resolve(false);
  const out = await chat(ask1, d);
  assertEquals(out.status, "disabled");
  assertEquals(out.text, "Mike isn't available yet. SOS, 112 and quick help still work.");
  assertEquals(log.claims, 0);
  assertEquals(log.asks.length, 0);
  assertEquals(out.remaining, null);
});

Deno.test("an access error gives unavailable with the cards, no claim and no model call", async () => {
  const { d, log } = deps([]);
  d.hasAccess = () => Promise.reject(new Error("db down"));
  const out = await chat(ask1, d);
  assertEquals(out.status, "unavailable");
  assertEquals(out.immediate_danger, false);
  assertEquals(out.actions, CARDS);
  assertEquals(log.claims, 0);
  assertEquals(log.asks.length, 0);
});

Deno.test("a refused claim gives limited with remaining 0 and no model call", async () => {
  const { d, log } = deps([]);
  d.claim = () => Promise.resolve({ allowed: false, remaining: 0, usageId: null });
  const out = await chat(ask1, d);
  assertEquals(out.status, "limited");
  assertEquals(out.text, "You've used today's messages with Mike. SOS, 112 and quick help still work.");
  assertEquals(out.remaining, 0);
  assertEquals(log.asks.length, 0);
  assertEquals(log.finish.length, 0);
});

Deno.test("a claim error gives unavailable without a model call", async () => {
  const { d, log } = deps([]);
  d.claim = () => Promise.reject(new Error("db down"));
  const out = await chat(ask1, d);
  assertEquals(out.status, "unavailable");
  assertEquals(out.text, "Mike can't reply right now. If you're in danger, call 112 or swipe SOS.");
  assertEquals(out.actions, CARDS);
  assertEquals(log.asks.length, 0);
});

Deno.test("a plain reply is returned with remaining and recorded as ok", async () => {
  const { d, log } = deps([reply({ text: "Use Network to add a contact." })]);
  const out = await chat(ask1, d);
  assertEquals(out.status, "ok");
  assertEquals(out.text, "Use Network to add a contact.");
  assertEquals(out.remaining, 39);
  assertEquals(out.updates, null);
  assertEquals(log.asks.length, 1);
  assertEquals(log.finish.length, 1);
  assertEquals(log.finish[0][0], "u1");
  assertEquals(log.finish[0][1], "ok");
  assertEquals(log.finish[0][2], { input: 10, output: 5 });
});

Deno.test("danger returns at once with no second call, even when updates are wanted", async () => {
  const { d, log } = deps([reply({ text: "Press SOS now.", immediate_danger: true, wants_updates: true })]);
  const out = await chat(ask1, d);
  assertEquals(log.asks.length, 1);
  assertEquals(out.immediate_danger, true);
  assertEquals(out.actions.slice(0, 2), CARDS);
  assertEquals(out.updates, UPDATES);
  assertEquals(out.text, "Press SOS now.");
});

Deno.test("danger with a show_sos action and no flag still gets the cards and no second call", async () => {
  const { d, log } = deps([reply({
    text: "Use SOS.", actions: [{ type: "show_sos", name: null }],
  })]);
  const out = await chat(ask1, d);
  assertEquals(out.immediate_danger, true);
  assertEquals(log.asks.length, 1);
});

Deno.test("danger without wants_updates never loads updates", async () => {
  const { d, log } = deps([reply({ immediate_danger: true })]);
  const out = await chat(ask1, d);
  assertEquals(log.updatesCalls, 0);
  assertEquals(out.updates, null);
});

Deno.test("danger drops updates that take over 2 seconds, and does not wait for them", async () => {
  const { d } = deps([reply({ immediate_danger: true, wants_updates: true })], {
    updates: () => new Promise((resolve) => setTimeout(() => resolve(UPDATES), 400)),
  });
  const t = Date.now();
  const out = await chat(ask1, d, 20_000, { dangerUpdatesMs: 30 });
  assert(Date.now() - t < 300);
  assertEquals(out.updates, null);
  assertEquals(out.immediate_danger, true);
  await new Promise((r) => setTimeout(r, 450)); // let the slow timer finish inside the test
});

Deno.test("danger with updates that fail still returns the reply", async () => {
  const { d } = deps([reply({ immediate_danger: true, wants_updates: true })], {
    updates: () => Promise.reject(new Error("x")),
  });
  const out = await chat(ask1, d);
  assertEquals(out.updates, null);
  assertEquals(out.immediate_danger, true);
});

Deno.test("wants_updates makes exactly one second call, with history, first text and updates message", async () => {
  const { d, log } = deps([
    reply({ text: "I will look.", wants_updates: true }),
    reply({ text: "Here is what I found.", wants_updates: true }),
  ]);
  const out = await chat([
    { role: "user", text: "hi" }, { role: "assistant", text: "Hello." },
    { role: "user", text: "news near me?" },
  ], d);
  assertEquals(log.asks.length, 2);
  assertEquals(log.updatesCalls, 1);
  const second = log.asks[1].messages;
  assertEquals(second.length, 5);
  assertEquals(second[3], { role: "assistant", content: "I will look." });
  assertEquals(second[4].role, "user");
  assert(String(second[4].content).includes("Safen looked for recent updates"));
  assertEquals(out.text, "Here is what I found.");
  assertEquals(out.updates, UPDATES);
  assertEquals(out.immediate_danger, false);
  assertEquals(log.finish[0][2], { input: 20, output: 10 });
  assertEquals(log.finish[0][1], "ok");
});

Deno.test("updates are given to the model with local items first, then national", async () => {
  const mk = (id: string, scope: "state" | "national") => ({
    id, kind: "news" as const, headline: `H-${id}`, summary: "s", category: "fire", severity: "info",
    occurred_at: "2026-12-21T10:00:00Z", source_label: "Punch", source_url: null, scope,
  });
  const { d, log } = deps([reply({ wants_updates: true }), reply()], {
    updates: () => Promise.resolve({ ...UPDATES, local: [mk("a", "state")], national: [mk("b", "national")] }),
  });
  await chat(ask1, d);
  const msg = String(log.asks[1].messages[2].content);
  assert(msg.indexOf("H-a") !== -1 && msg.indexOf("H-a") < msg.indexOf("H-b"));
});

Deno.test("a second reply with wants_updates is ignored", async () => {
  const { d, log } = deps([reply({ wants_updates: true }), reply({ wants_updates: true, text: "Done." })]);
  const out = await chat(ask1, d);
  assertEquals(log.asks.length, 2);
  assertEquals(out.text, "Done.");
});

Deno.test("if the second call fails, the first text is returned with the updates", async () => {
  const { d, log } = deps([reply({ text: "I will look.", wants_updates: true }), failed("http")]);
  const out = await chat(ask1, d);
  assertEquals(out.status, "ok");
  assert(out.text.startsWith("I will look."));
  assert(out.text.endsWith("I found no recent updates. That doesn't mean there is no danger."));
  assertEquals(out.updates, UPDATES);
  assertEquals(log.finish[0][2], { input: 10, output: 5 });
});

Deno.test("if the second reply is invalid JSON, the first text is returned with the updates", async () => {
  const { d } = deps([reply({ text: "I will look.", wants_updates: true }),
    { ok: true, raw: "not json", usage: { input: 1, output: 1 } }]);
  const out = await chat(ask1, d);
  assert(out.text.startsWith("I will look."));
  assertEquals(out.updates, UPDATES);
});

Deno.test("if loading updates fails, the first text and a fixed sentence are returned, updates null", async () => {
  const { d, log } = deps([reply({ text: "I will look.", wants_updates: true })], {
    updates: () => Promise.reject(new Error("db")),
  });
  const out = await chat(ask1, d);
  assertEquals(log.asks.length, 1);
  assertEquals(out.status, "ok");
  assertEquals(out.updates, null);
  assert(out.text.startsWith("I will look."));
  assert(/couldn't load the updates/.test(out.text));
  assert(/doesn't mean there is no danger/.test(out.text));
  assertEquals(log.finish[0][1], "ok");
});

Deno.test("danger in the second reply makes the final response danger, with SOS and 112", async () => {
  const { d } = deps([
    reply({ wants_updates: true }),
    reply({ text: "A robbery was reported. Press SOS if you are in danger.", immediate_danger: true }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.immediate_danger, true);
  assertEquals(out.actions.slice(0, 2), CARDS);
  assertEquals(out.updates, UPDATES);
});

Deno.test("a provider error with no tokens gives unavailable, the cards, finish unavailable and an uncounted remaining", async () => {
  const { d, log } = deps([failed("http")]);
  const out = await chat(ask1, d);
  assertEquals(out.status, "unavailable");
  assertEquals(out.text, "Mike can't reply right now. If you're in danger, call 112 or swipe SOS.");
  assertEquals(out.immediate_danger, false);
  assertEquals(out.actions, CARDS);
  assertEquals(out.remaining, 40); // the SQL does not count an `unavailable` message
  assertEquals(log.finish[0][1], "unavailable");
});

for (const error of ["http", "network", "rate_limited"] as const) {
  Deno.test(`a ${error} error with no tokens is recorded as unavailable`, async () => {
    const { d, log } = deps([failed(error)]);
    await chat(ask1, d);
    assertEquals(log.finish[0][1], "unavailable");
  });
}

for (const error of ["truncated", "empty", "timeout"] as const) {
  Deno.test(`a ${error} error may have been paid for, so it is recorded as failed and counted`, async () => {
    const { d, log } = deps([failed(error)]);
    const out = await chat(ask1, d);
    assertEquals(out.status, "unavailable");
    assertEquals(out.actions, CARDS);
    assertEquals(log.finish[0][1], "failed");
    assertEquals(out.remaining, 39);
  });
}

Deno.test("any provider error that used tokens is recorded as failed", async () => {
  const { d, log } = deps([failed("http", 7)]);
  await chat(ask1, d);
  assertEquals(log.finish[0][1], "failed");
  assertEquals(log.finish[0][2], { input: 7, output: 0 });
});

Deno.test("an unparseable reply gives unavailable, but is recorded as failed because it was paid for", async () => {
  const { d, log } = deps([{ ok: true, raw: "{nope", usage: { input: 4, output: 2 } }]);
  const out = await chat(ask1, d);
  assertEquals(out.status, "unavailable");
  assertEquals(out.remaining, 39);
  assertEquals(log.finish[0][1], "failed");
});

Deno.test("a refusal returns the fixed reply with the cards", async () => {
  const { d, log } = deps([failed("refused")]);
  const out = await chat(ask1, d);
  assertEquals(out.status, "ok");
  assertEquals(out.text, "I can't help with that. If you're in danger, call 112 or swipe SOS.");
  assertEquals(out.actions, CARDS);
  assertEquals(out.immediate_danger, false);
  assertEquals(log.finish[0][1], "refused");
});

Deno.test("both calls share one signal, and the budget aborts it", async () => {
  const { d, log } = deps([reply({ wants_updates: true }), reply()]);
  await chat(ask1, d);
  assert(log.asks[0].signal === log.asks[1].signal);

  const slow = deps([() => new Promise((resolve) => {
    // never answers until the budget aborts
    slowSignal!.addEventListener("abort", () => resolve(failed("timeout")));
  })]);
  let slowSignal: AbortSignal | undefined;
  const origAsk = slow.d.ask;
  slow.d.ask = (m, s) => { slowSignal = s; return origAsk(m, s); };
  const out = await chat(ask1, slow.d, 40);
  assertEquals(out.status, "unavailable");
  assert(slowSignal!.aborted);
});

Deno.test("the budget also stops a slow updates load", async () => {
  const { d, log } = deps([reply({ text: "I will look.", wants_updates: true })], {
    updates: () => new Promise((resolve) => setTimeout(() => resolve(UPDATES), 300)),
  });
  const t = Date.now();
  const out = await chat(ask1, d, 40);
  assert(Date.now() - t < 250);
  assertEquals(log.asks.length, 1);
  assert(/couldn't load the updates/.test(out.text));
  await new Promise((r) => setTimeout(r, 350));
});

Deno.test("finish never receives message text", async () => {
  const { d, log } = deps([reply({ text: "SECRET-REPLY" })]);
  await chat([{ role: "user", text: "SECRET-USER" }], d);
  assert(!JSON.stringify(log.finish).includes("SECRET"));
  assertEquals(log.finish[0].length, 4);
});

Deno.test("a failing finish does not lose the reply", async () => {
  const { d } = deps([reply({ text: "Fine." })], { finish: () => Promise.reject(new Error("db")) });
  const out = await chat(ask1, d);
  assertEquals(out.text, "Fine.");
});

Deno.test("a hanging finish does not delay the reply for long", async () => {
  const { d } = deps([reply({ text: "Fine." })], {
    finish: () => new Promise((resolve) => setTimeout(resolve, 400)),
  });
  const t = Date.now();
  const out = await chat(ask1, d, 20_000, { finishWaitMs: 30 });
  assert(Date.now() - t < 300);
  assertEquals(out.text, "Fine.");
  await new Promise((r) => setTimeout(r, 450));
});

Deno.test("userText passed to the number check is the user's own messages only", async () => {
  // The user typed 0803 123 4567 in the first message; Claude repeats it in an add_contact.
  const phoneReply = reply({
    actions: [{ type: "add_contact", name: "Ada", relationship: null, phone: "08031234567" }],
  });
  const typed = deps([phoneReply]);
  const out = await chat([
    { role: "user", text: "my sister Ada is 0803 123 4567" },
    { role: "assistant", text: "Okay." }, { role: "user", text: "add her" },
  ], typed.d);
  assertEquals((out.actions[0] as { phone: string | null }).phone, "08031234567");

  // The same number only in Mike's own earlier reply is not the user's: it is removed.
  const untyped = deps([phoneReply]);
  const out2 = await chat([
    { role: "user", text: "add my sister Ada" },
    { role: "assistant", text: "Her number is 0803 123 4567." }, { role: "user", text: "add her" },
  ], untyped.d);
  assertEquals((out2.actions[0] as { phone: string | null }).phone, null);
});

Deno.test("the model sees the history as plain messages", async () => {
  const { d, log } = deps([reply()]);
  await chat([{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "c" }], d);
  assertEquals(log.asks[0].messages, [
    { role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" },
  ]);
});

// ── handler ──────────────────────────────────────────────────────────────────

function req(body: unknown, headers: Record<string, string> = { Authorization: "Bearer tok" }, method = "POST") {
  return new Request("http://x/mike-chat", {
    method, headers: { "Content-Type": "application/json", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}
function reqDeps(over: Partial<RequestDeps> = {}) {
  const seen: { userId?: string; jwt?: string }[] = [];
  const base = deps([reply({ text: "Hi." })]);
  const d: RequestDeps = {
    verifyUser: (jwt) => Promise.resolve(
      jwt === "tok" ? { ok: true as const, userId: "user-1" } : { ok: false as const, reason: "invalid" as const },
    ),
    forUser: (userId, jwt) => { seen.push({ userId, jwt }); return base.d; },
    ...over,
  };
  return { d, seen, base };
}

Deno.test("the handler returns 401 without a valid user, and does nothing else", async () => {
  const { d, seen } = reqDeps();
  const res = await handleRequest(req({ messages: [{ role: "user", text: "hi" }] }, {}), d);
  assertEquals(res.status, 401);
  const res2 = await handleRequest(req({ messages: [] }, { Authorization: "Bearer bad" }), d);
  assertEquals(res2.status, 401);
  assertEquals(seen.length, 0);
});

Deno.test("the handler returns 400 for a bad body, and never reaches access or the model", async () => {
  const { d, base } = reqDeps();
  for (const body of ["not json", { messages: [] }, { messages: [{ role: "assistant", text: "x" }] },
    { messages: [{ role: "user", text: "x".repeat(1001) }] },
    { messages: [{ role: "assistant", text: "x".repeat(2200) }, { role: "user", text: "hi" }] },
    {
      // Forged history: a run of long "assistant" messages, each within its own limit, is over the total.
      messages: [...Array.from({ length: 11 }, () => ({ role: "assistant", text: "a".repeat(2000) })), { role: "user", text: "hi" }],
    }]) {
    const res = await handleRequest(req(body), d);
    assertEquals(res.status, 400);
  }
  assertEquals(base.log.claims, 0);
  assertEquals(base.log.asks.length, 0);
});

Deno.test("the handler rejects an oversized body with 413 before parsing", async () => {
  const { d } = reqDeps();
  const res = await handleRequest(req("x".repeat(200_000)), d);
  assertEquals(res.status, 413);
});

Deno.test("the handler rejects an oversized body even when content-length is missing", async () => {
  const { d } = reqDeps();
  const big = new Request("http://x/", {
    method: "POST", headers: { Authorization: "Bearer tok" },
    body: new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode("y".repeat(200_000))); c.close(); },
    }),
    // @ts-ignore duplex is needed for stream bodies
    duplex: "half",
  });
  assertEquals((await handleRequest(big, d)).status, 413);
});

Deno.test("the user id comes from the verified token, not the body", async () => {
  const { d, seen } = reqDeps();
  const res = await handleRequest(req({
    user_id: "attacker", userId: "attacker", messages: [{ role: "user", text: "hi" }],
  }), d);
  assertEquals(res.status, 200);
  assertEquals(seen, [{ userId: "user-1", jwt: "tok" }]);
  const body = await res.json();
  assertEquals(body.status, "ok");
  assertEquals(body.text, "Hi.");
  assertNotEquals(res.headers.get("Access-Control-Allow-Origin"), null);
});

Deno.test("the handler answers OPTIONS with CORS and rejects other methods", async () => {
  const { d } = reqDeps();
  const o = await handleRequest(req(null, {}, "OPTIONS"), d);
  assertEquals(o.status, 200);
  assertEquals((await handleRequest(req(null, {}, "GET"), d)).status, 405);
});

Deno.test("an unexpected error gives a generic 500 with no detail", async () => {
  const { d } = reqDeps({ forUser: () => { throw new Error("secret detail user-1"); } });
  const res = await handleRequest(req({ messages: [{ role: "user", text: "hi" }] }), d);
  assertEquals(res.status, 500);
  assertEquals(await res.json(), { error: "internal" });
});

Deno.test("an auth outage gives 503 with a generic body, a bad token gives 401", async () => {
  const { d, seen } = reqDeps({ verifyUser: () => Promise.resolve({ ok: false, reason: "unavailable" }) });
  const res = await handleRequest(req({ messages: [{ role: "user", text: "hi" }] }), d);
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: "unavailable" });
  assertEquals(seen.length, 0);
});

// ── time budget ──────────────────────────────────────────────────────────────

Deno.test("an ask that ignores its signal is cut off at the budget and recorded as failed", async () => {
  const { d, log } = deps([() => never<ProviderResult>()]);
  const t = Date.now();
  const out = await chat(ask1, d, 60);
  assert(Date.now() - t < 500);
  assertEquals(out.status, "unavailable");
  assertEquals(out.actions, CARDS);
  assertEquals(log.finish[0][1], "failed");
});

Deno.test("a hanging access check gives unavailable with the cards, and nothing else runs", async () => {
  const { d, log } = deps([], { hasAccess: () => never<boolean>() });
  const t = Date.now();
  const out = await chat(ask1, d, 60);
  assert(Date.now() - t < 500);
  assertEquals(out.status, "unavailable");
  assertEquals(out.actions, CARDS);
  assertEquals(log.claims, 0);
  assertEquals(log.asks.length, 0);
});

Deno.test("a hanging claim gives unavailable with the cards and no model call", async () => {
  const { d, log } = deps([], { claim: () => never() });
  const t = Date.now();
  const out = await chat(ask1, d, 60);
  assert(Date.now() - t < 500);
  assertEquals(out.status, "unavailable");
  assertEquals(out.actions, CARDS);
  assertEquals(log.asks.length, 0);
});

Deno.test("a claim that finishes after the deadline is finished as unavailable, without delaying the reply", async () => {
  const { d, log } = deps([], {
    claim: () => sleep(120).then(() => ({ allowed: true, remaining: 39, usageId: "late" })),
  });
  const t = Date.now();
  const out = await chat(ask1, d, 40);
  assert(Date.now() - t < 110);
  assertEquals(out.status, "unavailable");
  assertEquals(log.asks.length, 0);
  await sleep(200);
  assertEquals(log.finish.length, 1);
  assertEquals(log.finish[0][0], "late");
  assertEquals(log.finish[0][1], "unavailable");
});

Deno.test("access and claim that reject or throw are handled without an unhandled rejection", async () => {
  const { d } = deps([], { hasAccess: () => { throw new Error("sync"); } });
  assertEquals((await chat(ask1, d)).status, "unavailable");
  const two = deps([], { claim: () => { throw new Error("sync"); } });
  assertEquals((await chat(ask1, two.d)).status, "unavailable");
  const three = deps([() => { throw new Error("sync"); }]);
  assertEquals((await chat(ask1, three.d)).status, "unavailable");
});

Deno.test("a second call that times out returns the first text with the updates, recorded as ok", async () => {
  const { d, log } = deps([reply({ text: "I will look.", wants_updates: true }), () => never<ProviderResult>()]);
  const t = Date.now();
  const out = await chat(ask1, d, 80);
  assert(Date.now() - t < 500);
  assertEquals(out.status, "ok");
  assert(out.text.startsWith("I will look."));
  assertEquals(out.updates, UPDATES);
  assertEquals(log.finish[0][1], "ok");
});

Deno.test("the danger wait for updates is the lesser of 2 seconds and the time left", async () => {
  const { d } = deps([reply({ immediate_danger: true, wants_updates: true })], {
    updates: () => sleep(300).then(() => UPDATES),
  });
  const t = Date.now();
  const out = await chat(ask1, d, 50); // default danger wait is 2 s, but only ~50 ms are left
  assert(Date.now() - t < 250);
  assertEquals(out.updates, null);
  await sleep(350);
});

// ── second reply details ─────────────────────────────────────────────────────

Deno.test("a second call that fails with no updates says so, with a fixed sentence", async () => {
  const { d } = deps([reply({ text: "I will look.", wants_updates: true }), failed("http")]);
  const out = await chat(ask1, d);
  assertEquals(out.text, "I will look.\n\nI found no recent updates. That doesn't mean there is no danger.");
});

Deno.test("a second call that fails when nearby reports were not searched says that instead", async () => {
  const { d } = deps([reply({ text: "I will look.", wants_updates: true }), failed("http")], {
    updates: () => Promise.resolve({ ...UPDATES, nearbySearched: false }),
  });
  const out = await chat(ask1, d);
  assertEquals(
    out.text,
    "I will look.\n\nI couldn't check nearby reports without a recent location. That doesn't mean there is no danger.",
  );
});

Deno.test("a second call that fails with updates present adds no sentence", async () => {
  const item = {
    id: "a", kind: "news" as const, headline: "H", summary: "s", category: "fire", severity: "info",
    occurred_at: "2026-12-21T10:00:00Z", source_label: "Punch", source_url: null, scope: "state" as const,
  };
  const { d } = deps([reply({ text: "I will look.", wants_updates: true }), failed("http")], {
    updates: () => Promise.resolve({ ...UPDATES, local: [item] }),
  });
  assertEquals((await chat(ask1, d)).text, "I will look.");
});

const act = (screen: string) => ({ type: "open_screen", screen });
const open = (screen: string): MikeAction => ({ type: "open_screen", screen } as MikeAction);

Deno.test("a second reply with no actions or topic keeps the first reply's", async () => {
  const { d } = deps([
    reply({ wants_updates: true, actions: [act("contacts")], guidance_topic: "robbery" }),
    reply({ text: "Done.", actions: [], guidance_topic: null }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions, [open("contacts")]);
  assertEquals(out.guidance_topic, "robbery");
});

Deno.test("with actions in both, the second's come first, then the first's that are not duplicates, up to 3", async () => {
  const { d } = deps([
    reply({ wants_updates: true, actions: [act("contacts"), act("report"), act("updates")] }),
    reply({ text: "Done.", actions: [act("report"), act("helplines")], guidance_topic: "fire" }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions, [open("report"), open("helplines"), open("contacts")]);
  assertEquals(out.guidance_topic, "fire");
});

Deno.test("SOS and 112 always win the merge", async () => {
  const { d } = deps([
    reply({ wants_updates: true, actions: [act("contacts"), act("report"), act("updates")] }),
    reply({ text: "Press SOS.", immediate_danger: true, actions: [act("helplines"), act("permissions")] }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions.length, 3);
  assertEquals(out.actions.slice(0, 2), CARDS);
  assertEquals(out.immediate_danger, true);
});

// ── model call started, and merge keeps 112 ──────────────────────────────────

Deno.test("an ask that never reached the model before the deadline is unavailable, not failed", async () => {
  const { d, log } = deps([]);
  d.ask = () => never<ProviderResult>(); // never calls the started callback
  const out = await chat(ask1, d, 40);
  assertEquals(out.status, "unavailable");
  assertEquals(log.finish[0][1], "unavailable");
  assertEquals(out.remaining, 40);
});

Deno.test("an ask that throws after the model call began is recorded as failed", async () => {
  const { d, log } = deps([]);
  d.ask = (_m, _s, started) => { started?.(); throw new Error("boom"); };
  const out = await chat(ask1, d);
  assertEquals(out.status, "unavailable");
  assertEquals(out.actions, CARDS);
  assertEquals(log.finish[0][1], "failed");
  assertEquals(out.remaining, 39);
});

Deno.test("an ask that rejects after the model call began is recorded as failed", async () => {
  const { d, log } = deps([]);
  d.ask = (_m, _s, started) => { started?.(); return Promise.reject(new Error("boom")); };
  await chat(ask1, d);
  assertEquals(log.finish[0][1], "failed");
});

Deno.test("an ask that throws before the model call began is unavailable", async () => {
  const { d, log } = deps([]);
  d.ask = () => { throw new Error("boom"); };
  await chat(ask1, d);
  assertEquals(log.finish[0][1], "unavailable");
});

const H112: MikeAction = { type: "show_helpline", state_code: null };
const screens = (...names: string[]) => names.map(act);

Deno.test("the first reply's 112 card is kept when the second has three other actions", async () => {
  const { d } = deps([
    reply({ wants_updates: true, actions: [{ type: "show_helpline", state_code: null }] }),
    reply({ text: "Done.", actions: screens("contacts", "report", "updates") }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions.length, 3);
  assert(out.actions.some((a) => a.type === "show_helpline" && a.state_code === null));
  assertEquals(out.immediate_danger, false);
});

Deno.test("112 survives the cap when the first reply also has a state helpline and a screen", async () => {
  const { d } = deps([
    reply({
      wants_updates: true,
      actions: [{ type: "show_helpline", state_code: "LA" }, act("permissions"), { type: "show_helpline", state_code: null }],
    }),
    reply({ text: "Done.", actions: screens("contacts", "report") }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions.length, 3);
  assert(out.actions.some((a) => a.type === "show_helpline" && a.state_code === null));
});

Deno.test("a 112 card added because an invented number was removed is kept through the merge", async () => {
  const { d } = deps([
    reply({ text: "Call 08099999999 now.", wants_updates: true, actions: screens("contacts") }),
    reply({ text: "Done.", actions: screens("contacts", "report", "updates") }),
  ]);
  const out = await chat(ask1, d);
  assertEquals(out.actions.length, 3);
  assert(out.actions.some((a) => a.type === "show_helpline" && a.state_code === null));
});

Deno.test("112 in both replies appears once, and none is added when neither had it", async () => {
  const both = deps([
    reply({ wants_updates: true, actions: [H112] }),
    reply({ text: "Done.", actions: [H112, act("contacts")] }),
  ]);
  const out = await chat(ask1, both.d);
  assertEquals(out.actions.filter((a) => a.type === "show_helpline").length, 1);

  const none = deps([
    reply({ wants_updates: true, actions: screens("contacts") }),
    reply({ text: "Done.", actions: screens("report", "updates") }),
  ]);
  const out2 = await chat(ask1, none.d);
  assert(!out2.actions.some((a) => a.type === "show_helpline" || a.type === "show_sos"));
});

// ── Pidgin ───────────────────────────────────────────────────────────────────

const NO_MEAN = "That one no mean say danger no dey.";
const pidginLook = () => reply({ language: "pcm", text: "Make I check.", wants_updates: true });

Deno.test("a Pidgin reply gets Pidgin notes", async () => {
  const noUpdates = deps([pidginLook(), failed("http")]);
  assertEquals((await chat(ask1, noUpdates.d)).text, `Make I check.\n\nI no see any recent update. ${NO_MEAN}`);

  const noNearby = deps([pidginLook(), failed("http")], {
    updates: () => Promise.resolve({ ...UPDATES, nearbySearched: false }),
  });
  assertEquals(
    (await chat(ask1, noNearby.d)).text,
    `Make I check.\n\nI no fit check reports wey dey near you, because I no get your recent location. ${NO_MEAN}`,
  );

  const loadFailed = deps([pidginLook()], { updates: () => Promise.reject(new Error("db")) });
  assertEquals((await chat(ask1, loadFailed.d)).text, `Make I check.\n\nI no fit load the updates now. ${NO_MEAN}`);
});

Deno.test("the language is not part of the response to the app", async () => {
  const { d } = deps([reply({ language: "pcm", text: "I dey." })]);
  assertEquals("language" in (await chat(ask1, d)), false);
});

// ── no invented steps in danger ──────────────────────────────────────────────

Deno.test("a step the model made up is removed in danger, and a calm reply is left alone", async () => {
  const text = "Swipe SOS or call 112 now. Make you stay where people dey. You fit talk?";
  const danger = deps([reply({ language: "pcm", text, immediate_danger: true })]);
  assertEquals((await chat(ask1, danger.d)).text, "Swipe SOS or call 112 now. You fit talk?");
  const calm = deps([reply({ text: "Stay on Network, then tap Add." })]);
  assertEquals((await chat(ask1, calm.d)).text, "Stay on Network, then tap Add.");
});
