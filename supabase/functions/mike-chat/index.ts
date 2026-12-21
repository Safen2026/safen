// mike-chat: joins access, the daily limit, the reply contract, real updates and the
// Claude provider. chat() is pure orchestration over ChatDeps (unit-tested with fakes);
// handleRequest() does auth, body checks and CORS. Deno.serve lives in main.ts.
// Logs hold error codes only: never message text, reply text, user id, area or key.

import type Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import {
  applyDangerGuard, type ChatMessage, type GuidanceTopic, type MikeAction, type ModelReply,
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
  ask(messages: Anthropic.Beta.BetaMessageParam[], signal: AbortSignal): Promise<ProviderResult>;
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
};

function respond(
  status: ChatResponse["status"], text: string, over: Partial<ChatResponse> = {},
): ChatResponse {
  return {
    status, text, immediate_danger: false, guidance_topic: null, actions: [], updates: null,
    remaining: null, ...over,
  };
}

/** Resolves with the value, or null on rejection or after `ms`. The timer is always cleared. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); });
  try {
    return await Promise.race([p.catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function chat(
  messages: ChatMessage[], deps: ChatDeps, budgetMs = TOTAL_BUDGET_MS, limits: ChatLimits = {},
): Promise<ChatResponse> {
  const started = Date.now();

  let access: boolean;
  try {
    access = await deps.hasAccess();
  } catch {
    return respond("unavailable", TEXT.unavailable, { actions: SOS_AND_112 });
  }
  if (!access) return respond("disabled", TEXT.disabled);

  let claim: Awaited<ReturnType<ChatDeps["claim"]>>;
  try {
    claim = await deps.claim();
  } catch {
    return respond("unavailable", TEXT.unavailable, { actions: SOS_AND_112 });
  }
  if (!claim.allowed) return respond("limited", TEXT.limited, { remaining: 0 });

  const usage = { input: 0, output: 0 };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budgetMs);
  let outcome = "ok";
  let response: ChatResponse;
  try {
    const run = await converse(messages, deps, controller.signal, usage, started, budgetMs, limits);
    outcome = run.outcome;
    response = { ...run.response, remaining: claim.remaining };
  } catch {
    outcome = "unavailable";
    response = respond("unavailable", TEXT.unavailable, { actions: SOS_AND_112, remaining: claim.remaining });
  } finally {
    clearTimeout(timer);
  }

  if (claim.usageId !== null) {
    // Never lose or noticeably delay the reply for bookkeeping.
    await within(
      deps.finish(claim.usageId, outcome, usage, Date.now() - started),
      limits.finishWaitMs ?? FINISH_WAIT_MS,
    );
  }
  return response;
}

async function converse(
  messages: ChatMessage[], deps: ChatDeps, signal: AbortSignal,
  usage: { input: number; output: number }, started: number, budgetMs: number, limits: ChatLimits,
): Promise<{ outcome: string; response: ChatResponse }> {
  // Only the user's own words count as "typed": never Mike's replies or the updates message.
  const userText = messages.filter((m) => m.role === "user").map((m) => m.text).join("\n");
  const history: Anthropic.Beta.BetaMessageParam[] = messages.map((m) => ({ role: m.role, content: m.text }));
  const unavailable = () => ({
    outcome: "unavailable",
    response: respond("unavailable", TEXT.unavailable, { actions: SOS_AND_112 }),
  });

  const first = await deps.ask(history, signal);
  usage.input += first.usage.input;
  usage.output += first.usage.output;
  if (!first.ok) {
    if (first.error === "refused") {
      return { outcome: "refused", response: respond("ok", TEXT.refused, { actions: SOS_AND_112 }) };
    }
    return unavailable();
  }
  const parsed = parseReply(first.raw, userText);
  if (parsed === null) return unavailable();
  const one = applyDangerGuard(parsed);

  // Danger first: SOS and 112 appear only when the reply arrives.
  if (one.immediate_danger) {
    const updates = one.wants_updates
      ? await within(deps.updates(), limits.dangerUpdatesMs ?? DANGER_UPDATES_MS)
      : null;
    return { outcome: "ok", response: fromReply(one, updates) };
  }
  if (!one.wants_updates) return { outcome: "ok", response: fromReply(one, null) };

  const loaded = await within(deps.updates(), budgetMs - (Date.now() - started));
  if (loaded === null) {
    return {
      outcome: "ok",
      response: fromReply({ ...one, text: `${one.text}\n\n${TEXT.updatesFailed}` }, null),
    };
  }

  const items: UpdateItem[] = [...loaded.local, ...loaded.national];
  const note = buildUpdatesMessage(items, {
    areaKnown: loaded.areaKnown, nearbySearched: loaded.nearbySearched, now: new Date(),
  });
  const second = await deps.ask([
    ...history, { role: "assistant", content: one.text }, { role: "user", content: note },
  ], signal);
  usage.input += second.usage.input;
  usage.output += second.usage.output;
  const parsedTwo = second.ok ? parseReply(second.raw, userText) : null;
  if (parsedTwo === null) return { outcome: "ok", response: fromReply(one, loaded) }; // first text, with the updates
  // wants_updates on the second reply is ignored.
  return { outcome: "ok", response: fromReply(applyDangerGuard(parsedTwo), loaded) };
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
  /** The user id from a verified token, or null. */
  verifyUser(jwt: string): Promise<string | null>;
  /** Dependencies for chat(), bound to this verified user. */
  forUser(userId: string): ChatDeps;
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
    const userId = jwt === "" ? null : await d.verifyUser(jwt);
    if (userId === null) return json({ error: "unauthorized" }, 401);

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

    return json(await chat(parsed.messages, d.forUser(userId)));
  } catch {
    console.error("[mike-chat] internal");
    return json({ error: "internal" }, 500);
  }
}
