import { assertEquals, assertFalse } from "jsr:@std/assert@1";
import Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import { REPLY_SCHEMA } from "./contract.ts";
import { askModel } from "./provider.ts";

const OPUS = "claude-opus-5-5";
const HAIKU = "claude-haiku-5-5";
const SECRET = "my name is Ada, key sk-ant-secret";
const MESSAGES: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: SECRET }];

type Call = { body: Record<string, unknown>; options: Record<string, unknown> };

/** A stand-in client: records each call and answers with `respond`. */
function fakeClient(respond: () => unknown) {
  const calls: Call[] = [];
  const create = (body: Call["body"], options: Call["options"]) => {
    calls.push({ body, options });
    return Promise.resolve().then(respond);
  };
  return { calls, client: { beta: { messages: { create } } } as unknown as Pick<Anthropic, "beta"> };
}

function response(over: Record<string, unknown> = {}) {
  return {
    stop_reason: "end_turn", content: [{ type: "text", text: '{"text":"Hi"}' }],
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...over,
  };
}

async function ask(respond: () => unknown, model = OPUS, signal = new AbortController().signal) {
  const { calls, client } = fakeClient(respond);
  const result = await askModel("SYSTEM", MESSAGES, { model, signal, client });
  return { result, calls };
}

Deno.test("Opus: the exact request, with fallbacks and nothing the model rejects", async () => {
  const { calls } = await ask(() => response());
  assertEquals(calls.length, 1);
  // Equality also proves there is no thinking, temperature or tool_choice.
  assertEquals(calls[0].body, {
    model: OPUS,
    max_tokens: 4000,
    system: [{ type: "text", text: "SYSTEM", cache_control: { type: "ephemeral" } }],
    messages: MESSAGES,
    output_config: { effort: "low", format: { type: "json_schema", schema: REPLY_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
});

Deno.test("Haiku: the same request without fallbacks", async () => {
  const { calls } = await ask(() => response(), HAIKU);
  assertEquals(calls[0].body, {
    model: HAIKU,
    max_tokens: 4000,
    system: [{ type: "text", text: "SYSTEM", cache_control: { type: "ephemeral" } }],
    messages: MESSAGES,
    output_config: { effort: "low", format: { type: "json_schema", schema: REPLY_SCHEMA } },
  });
});

Deno.test("the abort signal is passed on and the SDK does not retry", async () => {
  const { signal } = new AbortController();
  const { calls } = await ask(() => response(), OPUS, signal);
  assertEquals(calls[0].options, { signal, maxRetries: 0 });
});

Deno.test("only text blocks are collected; cached input tokens count as input", async () => {
  const { result } = await ask(() => response({
    content: [
      { type: "thinking", thinking: "hidden", signature: "s" },
      { type: "fallback", from: { model: OPUS }, to: { model: "claude-opus-5" } },
      { type: "text", text: '{"text":' },
      { type: "text", text: '"Hi"}' },
    ],
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 300, cache_creation_input_tokens: 20 },
  }));
  assertEquals(result, { ok: true, raw: '{"text":"Hi"}', usage: { input: 330, output: 5 } });
});

Deno.test("missing cache counts are treated as zero", async () => {
  const { result } = await ask(() => response({
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: null },
  }));
  assertEquals(result.usage, { input: 10, output: 5 });
});

Deno.test("every attempt is counted when the API lists them, so a declined first one is not lost", async () => {
  const entry = (type: string, input_tokens: number, output_tokens: number) => ({
    type, input_tokens, output_tokens, cache_read_input_tokens: 100, cache_creation_input_tokens: 1,
  });
  const top = { input_tokens: 20, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 1 };
  const usageFor = async (iterations: unknown) =>
    (await ask(() => response({ usage: { ...top, iterations } }))).result.usage;
  assertEquals(await usageFor([entry("message", 10, 3), entry("fallback_message", 20, 7)]), { input: 232, output: 10 });
  for (const none of [[], null, undefined]) assertEquals(await usageFor(none), { input: 121, output: 7 });
});

Deno.test("refusal and max_tokens are checked before the content is read", async () => {
  for (const [stop_reason, error] of [
    ["refusal", "refused"], ["max_tokens", "truncated"], ["model_context_window_exceeded", "truncated"],
  ]) {
    const { result } = await ask(() => {
      const r = response({ stop_reason });
      Object.defineProperty(r, "content", { get: () => { throw new Error("content was read"); } });
      return r;
    });
    assertEquals(result, { ok: false, raw: "", error, usage: { input: 10, output: 5 } } as typeof result);
  }
});

Deno.test("a reply with no text is empty", async () => {
  for (const content of [[], [{ type: "thinking", thinking: "", signature: "s" }], [{ type: "text", text: " \n" }]]) {
    const { result } = await ask(() => response({ content }));
    assertEquals([result.ok, result.raw, result.error], [false, "", "empty"]);
  }
});

const throwing = (e: unknown) => () => { throw e; };
const apiError = (status: number) =>
  Anthropic.APIError.generate(status, { error: { type: "x", message: SECRET } }, SECRET, new Headers());

Deno.test("failures become short codes, never exceptions, and carry no text or key", async () => {
  const cases: [unknown, string][] = [
    [apiError(429), "rate_limited"],
    [new Anthropic.APIUserAbortError(), "timeout"],
    [new Anthropic.APIConnectionTimeoutError({ message: SECRET }), "timeout"],
    [apiError(400), "http"],
    [apiError(401), "http"],
    [apiError(529), "http"],
    [new Anthropic.APIConnectionError({ message: SECRET }), "network"],
    // Not an SDK error, so it came from reading a response that had already arrived (see the next test).
    [new TypeError(SECRET), "truncated"],
    [new SyntaxError(SECRET), "truncated"],
    ["a thrown string", "network"],
  ];
  for (const [thrown, error] of cases) {
    const { result } = await ask(throwing(thrown));
    assertEquals(result, { ok: false, raw: "", error, usage: { input: 0, output: 0 } } as typeof result);
    assertFalse(JSON.stringify(result).includes("Ada"));
  }
});

Deno.test("any failure after the signal fires is a timeout", async () => {
  const { result } = await ask(throwing(new DOMException("stop", "AbortError")), OPUS, AbortSignal.abort());
  assertEquals(result.error, "timeout");
});

Deno.test("a client that throws before returning a promise is still caught", async () => {
  const client = { beta: { messages: { create: throwing(new Error(SECRET)) } } } as unknown as Pick<Anthropic, "beta">;
  const result = await askModel("S", MESSAGES, { model: OPUS, signal: new AbortController().signal, client });
  assertEquals(result.error, "network");
});

Deno.test("nothing is logged", async () => {
  const names = ["log", "info", "warn", "error", "debug"] as const;
  const real = names.map((n) => console[n]);
  const logged: unknown[] = [];
  for (const n of names) console[n] = (...a: unknown[]) => { logged.push(a); };
  try {
    await ask(() => response());
    await ask(throwing(apiError(500)));
  } finally {
    names.forEach((n, i) => { console[n] = real[i]; });
  }
  assertEquals(logged, []);
});

Deno.test("a 200 with a broken or cut-off body is truncated, but a real connection failure is network", async () => {
  const json = { "content-type": "application/json" };
  const cut = () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('{"id":"x","cont')); c.error(new TypeError("terminated")); },
  }), { status: 200, headers: json });
  const cases: [string, typeof fetch, string][] = [
    ["invalid JSON", () => Promise.resolve(new Response("{not json", { status: 200, headers: json })), "truncated"],
    ["empty body", () => Promise.resolve(new Response("", { status: 200, headers: json })), "truncated"],
    ["cut-off body", () => Promise.resolve(cut()), "truncated"],
    ["no connection", () => Promise.reject(new TypeError("fetch failed")), "network"],
    ["server error", () => Promise.resolve(new Response("{}", { status: 500, headers: json })), "http"],
  ];
  for (const [name, fetchImpl, error] of cases) {
    const client = new Anthropic({ apiKey: "k", fetch: fetchImpl, maxRetries: 0 });
    const result = await askModel("system", MESSAGES, { model: HAIKU, signal: new AbortController().signal, client });
    assertEquals([name, result.ok, result.error], [name, false, error]);
  }
});
