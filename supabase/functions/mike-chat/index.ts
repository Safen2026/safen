// mike-chat: joins access, the daily limit, the reply contract, real updates and the
// Claude provider. chat() is pure orchestration over ChatDeps (unit-tested with fakes);
// handleRequest() does auth, body checks and CORS. Deno.serve lives in main.ts.
// Logs hold error codes only: never message text, reply text, user id, area or key.

import type Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import {
  applyDangerGuard, type ChatMessage, type GuidanceTopic, MAX_ACTIONS, type MikeAction, type ModelReply,
  parseReply, parseRequest,
} from "./contract.ts";
import { buildUpdatesMessage } from "./prompt.ts";
import type { ProviderResult } from "./provider.ts";
import type { UpdateItem, UpdatesResult } from "./updates.ts";

export interface ChatResponse {
  status: "ok" | "limited" | "unavailable" | "disabled";
  text: string;
  immediate_danger: boolean;
  guidance_topic: GuidanceTopic | null;
  actions: MikeAction[];
  updates: UpdatesResult | null;
  remaining: number | null;
}

export interface ChatDeps {
  hasAccess(): Promise<boolean>;
  claim(): Promise<{ allowed: boolean; remaining: number; usageId: string | null }>;
  /**
   * `onCallStarted` is called just before the request to the model is sent; until then nothing
   * can have been paid for, so a failure before it is not counted against the user.
   */
  ask(
    messages: Anthropic.Beta.BetaMessageParam[], signal: AbortSignal, onCallStarted?: () => void,
  ): Promise<ProviderResult>;
  updates(): Promise<UpdatesResult>;
  finish(
    usageId: string, outcome: string, usage: { input: number; output: number }, latencyMs: number,
  ): Promise<void>;
}

export interface ChatLimits {
  /** How long to wait for updates when the reply already signals danger. */
  dangerUpdatesMs?: number;
  /** How long to wait for the usage row to be finished before answering anyway. */
  finishWaitMs?: number;
}

export const TOTAL_BUDGET_MS = 20_000;
const DANGER_UPDATES_MS = 2_000;
const FINISH_WAIT_MS = 1_000;
/** 12 messages at their limits are under 52,000 characters; this leaves room for JSON and multi-byte text. */
export const MAX_BODY_BYTES = 128 * 1024;

const SOS_AND_112: MikeAction[] = [{ type: "show_helpline", state_code: null }, { type: "show_sos" }];

const TEXT = {
  unavailable: "Mike can't reply right now. If you're in danger, call 112 or swipe SOS.",
  limited: "You've used today's messages with Mike. SOS, 112 and quick help still work.",
  disabled: "Mike isn't available yet. SOS, 112 and quick help still work.",
  refused: "I can't help with that. If you're in danger, call 112 or swipe SOS.",
  updatesFailed: "I couldn't load the updates just now. That doesn't mean there is no danger.",
  noUpdates: "I found no recent updates. That doesn't mean there is no danger.",
  noNearbyCheck:
    "I couldn't check nearby reports without a recent location. That doesn't mean there is no danger.",
};

function respond(
  status: ChatResponse["status"], text: string, over: Partial<ChatResponse> = {},
): ChatResponse {
  return {
    status, text, immediate_danger: false, guidance_topic: null, actions: [], updates: null,
    remaining: null, ...over,
  };
}

type Settled<T> = { ok: true; value: T } | { ok: false; timedOut: boolean };

/**
 * Waits for `p` for at most `ms`. A rejection or a synchronous throw is a failure, not an
 * error. The timer is always cleared and a late rejection is always caught.
 */
async function settle<T>(make: () => Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Settled<T>>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, timedOut: true }), Math.max(0, ms));
  });
  const run = Promise.resolve().then(make).then(
    (value): Settled<T> => ({ ok: true, value }),
    (): Settled<T> => ({ ok: false, timedOut: false }),
  );
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const unavailableResponse = (remaining: number | null = null) =>
  respond("unavailable", TEXT.unavailable, { actions: SOS_AND_112, remaining });

/** `sent` is true once a request to the model has actually been made: only then can money have been spent. */
interface Run { usage: { input: number; output: number }; sent: boolean }

export async function chat(
  messages: ChatMessage[], deps: ChatDeps, budgetMs = TOTAL_BUDGET_MS, limits: ChatLimits = {},
): Promise<ChatResponse> {
  const started = Date.now();
  // One deadline for everything: every step below is raced against what is left of it.
  const left = () => Math.max(0, started + budgetMs - Date.now());

  const access = await settle(() => deps.hasAccess(), left());
  if (!access.ok) return unavailableResponse();
  if (!access.value) return respond("disabled", TEXT.disabled);

  const claimPromise = Promise.resolve().then(() => deps.claim());
  const claimed = await settle(() => claimPromise, left());
  if (!claimed.ok) {
    if (claimed.timedOut) {
      // The claim may still land after the deadline. Give that place back (`unavailable` is not counted),
      // without delaying the reply.
      claimPromise.then((late) => {
        if (late.allowed && late.usageId !== null) {
          return deps.finish(late.usageId, "unavailable", { input: 0, output: 0 }, Date.now() - started);
        }
      }).catch(() => {});
    }
    return unavailableResponse();
  }
  const claim = claimed.value;
  if (!claim.allowed) return respond("limited", TEXT.limited, { remaining: 0 });

  const run: Run = { usage: { input: 0, output: 0 }, sent: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), left());
  let outcome: string;
  let response: ChatResponse;
  try {
    ({ outcome, response } = await converse(messages, deps, controller.signal, run, left, limits));
  } catch {
    outcome = run.sent ? "failed" : "unavailable";
    response = unavailableResponse();
  } finally {
    clearTimeout(timer);
    // settle()'s deadline can win before the timer above fires: abort anyway, so a call
    // still running is never left going after the reply.
    controller.abort();
  }
  // `unavailable` is the one outcome the daily count skips, so it does not use up a message.
  response = { ...response, remaining: outcome === "unavailable" ? claim.remaining + 1 : claim.remaining };

  // Never lose or noticeably delay the reply for bookkeeping.
  const usageId = claim.usageId;
  if (usageId !== null) {
    await settle(
      () => deps.finish(usageId, outcome, run.usage, Date.now() - started),
      limits.finishWaitMs ?? FINISH_WAIT_MS,
    );
  }
  return response;
}

/**
 * The outcome recorded for a failed call. Anything that may have cost money is `failed`,
 * which the daily count includes; only errors with no tokens stay `unavailable`.
 */
function failureOutcome(r: ProviderResult): string {
  if (r.error === "refused") return "refused";
  if (r.usage.input + r.usage.output > 0) return "failed";
  return r.error === "timeout" || r.error === "truncated" || r.error === "empty" ? "failed" : "unavailable";
}

async function converse(
  messages: ChatMessage[], deps: ChatDeps, signal: AbortSignal, run: Run,
  left: () => number, limits: ChatLimits,
): Promise<{ outcome: string; response: ChatResponse }> {
  // Only the user's own words count as "typed": never Mike's replies or the updates message.
  const userText = messages.filter((m) => m.role === "user").map((m) => m.text).join("\n");
  const history: Anthropic.Beta.BetaMessageParam[] = messages.map((m) => ({ role: m.role, content: m.text }));

  /** One model call, cut off at the deadline even if it ignores its signal. */
  const askModel = async (list: Anthropic.Beta.BetaMessageParam[]): Promise<ProviderResult> => {
    const r = await settle(() => deps.ask(list, signal, () => { run.sent = true; }), left());
    // A call that timed out or threw is paid for only if the request had been sent, so the deciding
    // fact is `run.sent`, never which timer fired first. These error codes are internal: the user
    // sees the same `unavailable` response either way.
    const result: ProviderResult = r.ok
      ? r.value
      : {
        ok: false, raw: "", usage: { input: 0, output: 0 },
        error: !run.sent ? "http" : r.timedOut ? "timeout" : "truncated",
      };
    run.usage.input += result.usage.input;
    run.usage.output += result.usage.output;
    return result;
  };

  const first = await askModel(history);
  if (!first.ok) {
    if (first.error === "refused") {
      return { outcome: "refused", response: respond("ok", TEXT.refused, { actions: SOS_AND_112 }) };
    }
    return { outcome: failureOutcome(first), response: unavailableResponse() };
  }
  const parsed = parseReply(first.raw, userText);
  // An unparseable reply was still paid for.
  if (parsed === null) return { outcome: "failed", response: unavailableResponse() };
  const one = applyDangerGuard(parsed);

  // Danger first: SOS and 112 appear only when the reply arrives.
  if (one.immediate_danger) {
    let updates: UpdatesResult | null = null;
    if (one.wants_updates) {
      const r = await settle(() => deps.updates(), Math.min(limits.dangerUpdatesMs ?? DANGER_UPDATES_MS, left()));
      updates = r.ok ? r.value : null;
    }
    return { outcome: "ok", response: fromReply(one, updates) };
  }
  if (!one.wants_updates) return { outcome: "ok", response: fromReply(one, null) };

  const loaded = await settle(() => deps.updates(), left());
  if (!loaded.ok) {
    return {
      outcome: "ok",
      response: fromReply({ ...one, text: `${one.text}\n\n${TEXT.updatesFailed}` }, null),
    };
  }
  const updates = loaded.value;

  const items: UpdateItem[] = [...updates.local, ...updates.national];
  const note = buildUpdatesMessage(items, {
    areaKnown: updates.areaKnown, nearbySearched: updates.nearbySearched, now: new Date(),
  });
  const second = await askModel([
    ...history, { role: "assistant", content: one.text }, { role: "user", content: note },
  ]);
  const parsedTwo = second.ok ? parseReply(second.raw, userText) : null;
  if (parsedTwo === null) {
    // The first text stands. With no items, say so, so the user is not left with "I will look".
    const none = items.length > 0 ? "" : `\n\n${updates.nearbySearched ? TEXT.noUpdates : TEXT.noNearbyCheck}`;
    return { outcome: "ok", response: fromReply({ ...one, text: one.text + none }, updates) };
  }
  // wants_updates on the second reply is ignored.
  const two = applyDangerGuard(parsedTwo);
  return {
    outcome: "ok",
    response: fromReply({
      ...two,
      guidance_topic: two.guidance_topic ?? one.guidance_topic,
      actions: mergeActions(two.actions, one.actions),
    }, updates),
  };
}

/**
 * The second reply's actions first, then the first's that are not duplicates, at most 3. SOS and
 * the 112 card from either reply keep their place before the cap; nothing is added if neither had one.
 */
function mergeActions(second: MikeAction[], first: MikeAction[]): MikeAction[] {
  const seen = new Set<string>();
  const all = [...second, ...first].filter((a) => {
    const key = JSON.stringify(a);
    return !seen.has(key) && seen.add(key);
  });
  const must = (a: MikeAction) => a.type === "show_sos" || (a.type === "show_helpline" && a.state_code === null);
  while (all.length > MAX_ACTIONS) all.splice(all.findLastIndex((a) => !must(a)), 1);
  return all;
}

function fromReply(r: ModelReply, updates: UpdatesResult | null): ChatResponse {
  return respond("ok", r.text, {
    immediate_danger: r.immediate_danger, guidance_topic: r.guidance_topic, actions: r.actions, updates,
  });
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface RequestDeps {
  /** The user id for a token, "invalid" for a bad token, "unavailable" when auth itself is down. */
  verifyUser(jwt: string): Promise<{ ok: true; userId: string } | { ok: false; reason: "invalid" | "unavailable" }>;
  /** Dependencies for chat(), bound to this verified user and their own token. */
  forUser(userId: string, jwt: string): ChatDeps;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** Reads at most `max` bytes; null when the body is larger, whatever Content-Length says. */
async function readLimited(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

export async function handleRequest(req: Request, d: RequestDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const verified = jwt === "" ? { ok: false as const, reason: "invalid" as const } : await d.verifyUser(jwt);
    if (!verified.ok) {
      return verified.reason === "unavailable" ? json({ error: "unavailable" }, 503) : json({ error: "unauthorized" }, 401);
    }

    const text = await readLimited(req, MAX_BODY_BYTES);
    if (text === null) return json({ error: "request too large" }, 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: "invalid request" }, 400);
    }
    const parsed = parseRequest(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);

    return json(await chat(parsed.messages, d.forUser(verified.userId, jwt)));
  } catch {
    console.error("[mike-chat] internal");
    return json({ error: "internal" }, 500);
  }
}
