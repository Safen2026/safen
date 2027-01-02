// The reply contract for Mike. Claude returns one JSON reply per message in
// REPLY_SCHEMA; nothing runs until the user taps, so there are no tool calls.
// parseReply and applyDangerGuard are the safety gate: the app only ever sees a
// ModelReply that has passed through them. Mike prepares actions; the user confirms.

import {
  NUMBER_REMOVED, scrubNumbers, singleNumberKey, type Typed, typedNumbers, typedReference,
} from "./phoneNumbers.ts";

/** The language of Mike's text: simple English or Nigerian Pidgin (ISO code pcm). */
export type Language = "en" | "pcm";
export type GuidanceTopic = "kidnap_threat" | "robbery" | "accident" | "fire";
export type ScreenName =
  | "contacts" | "report" | "helplines" | "updates"
  | "medical_profile" | "permissions" | "safety_guidelines";
export type Relationship = "Parent" | "Sibling" | "Spouse" | "Friend" | "Colleague" | "Other";
export type ReportCategory = "medical" | "fire" | "security" | "missing_person";

export type MikeAction =
  | { type: "add_contact"; name: string; relationship: Relationship | null; phone: string | null }
  | { type: "start_check_in"; destination: string; minutes: number | null }
  | { type: "share_trip"; contact_name: string | null }
  | {
    type: "draft_report"; category: ReportCategory; details: string;
    last_seen_at: string | null; police_reference: string | null;
  }
  | { type: "show_helpline"; state_code: string | null } // null means 112
  | { type: "open_screen"; screen: ScreenName }
  | { type: "show_sos" };

export interface ModelReply {
  /** Only picks the server's own notes (UPDATE_NOTES). It is not sent to the app. */
  language: Language;
  text: string;
  immediate_danger: boolean;
  guidance_topic: GuidanceTopic | null;
  wants_updates: boolean;
  actions: MikeAction[];
}

export interface ChatMessage { role: "user" | "assistant"; text: string }

// ── limits ───────────────────────────────────────────────────────────────────

export const MAX_MESSAGES = 12;
export const MAX_USER_CHARS = 1000;
/** Cap on the reply text Claude may return (see parseReply). */
const MAX_TEXT = 2000;
/** Notes the server adds after a blank line ("\n\n") below Mike's own text, about the updates. */
export const UPDATE_NOTES: Record<Language, { failed: string; none: string; noNearbyCheck: string }> = {
  en: {
    failed: "I couldn't load the updates just now. That doesn't mean there is no danger.",
    none: "I found no recent updates. That doesn't mean there is no danger.",
    noNearbyCheck:
      "I couldn't check nearby reports without a recent location. That doesn't mean there is no danger.",
  },
  pcm: {
    failed: "I no fit load the updates now. That one no mean say danger no dey.",
    none: "I no see any recent update. That one no mean say danger no dey.",
    noNearbyCheck:
      "I no fit check reports wey dey near you, because I no get your recent location. That one no mean say danger no dey.",
  },
};
/**
 * The most the server can send as one reply: the capped text, a blank line and the longest note.
 * A longer "assistant" message did not come from us, and would only add to the cost of the call.
 */
export const MAX_ASSISTANT_CHARS = MAX_TEXT + 2 +
  Math.max(...Object.values(UPDATE_NOTES).flatMap((notes) => Object.values(notes)).map((n) => n.length));
/**
 * Cap on the characters of all messages in one request together: the longest real chat the app can
 * send (alternating turns, each at its own limit). Forged runs of long "assistant" messages go over it.
 */
export const MAX_TOTAL_CHARS = (MAX_MESSAGES / 2) * (MAX_USER_CHARS + MAX_ASSISTANT_CHARS);
export const MAX_ACTIONS = 3;
export const MIN_CHECK_IN_MINUTES = 1;
export const MAX_CHECK_IN_MINUTES = 43200; // 30 days

// Caps on strings that reach the app, so one huge field cannot get through. MAX_TEXT is above.
const MAX_NAME = 80; // contact names
const MAX_PLACE = 200; // check-in destination
const MAX_DETAILS = 1000; // draft report details
const MAX_SHORT = 100; // last_seen_at, police_reference

// ── enums ────────────────────────────────────────────────────────────────────

const LANGUAGES = ["en", "pcm"] as const;
const GUIDANCE_TOPICS = ["kidnap_threat", "robbery", "accident", "fire"] as const;
const SCREENS = [
  "contacts", "report", "helplines", "updates",
  "medical_profile", "permissions", "safety_guidelines",
] as const;
const RELATIONSHIPS = ["Parent", "Sibling", "Spouse", "Friend", "Colleague", "Other"] as const;
const CATEGORIES = ["medical", "fire", "security", "missing_person"] as const;
const ACTION_TYPES = [
  "add_contact", "start_check_in", "share_trip", "draft_report",
  "show_helpline", "open_screen", "show_sos",
] as const;

/** Must match stateCode in POLICE_PRO_NUMBERS (src/data/policeNumbers.ts); a Jest test compares them. */
export const STATE_CODES: readonly string[] = [
  "AB", "AD", "AK", "AN", "BA", "BY", "BE", "BO", "CR", "DE", "EB", "ED", "EK",
  "EN", "FC", "GO", "IM", "JI", "KD", "KN", "KT", "KE", "KO", "KW", "LA", "NA",
  "NI", "OG", "ON", "OS", "OY", "PL", "RI", "SO", "TA", "YO", "ZA",
];

// ── schema for Claude's structured outputs ───────────────────────────────────
// Only keywords Claude accepts: no oneOf, minimum, maxLength and so on, so limits
// live in parseReply. An action is one flat object: `type` plus every other field,
// nullable (12 nullable action fields + guidance_topic = 13, limit is 16).

const nullableString = { type: ["string", "null"] };
// Claude rejects an enum beside a list of types (400), so a nullable enum has to be an anyOf.
const nullableEnum = (values: readonly string[]) => ({
  anyOf: [{ type: "string", enum: [...values] }, { type: "null" }],
});

export const REPLY_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["language", "text", "immediate_danger", "guidance_topic", "wants_updates", "actions"],
  properties: {
    // First, so the language is chosen before the text is written.
    language: { type: "string", enum: [...LANGUAGES] },
    text: { type: "string" },
    immediate_danger: { type: "boolean" },
    guidance_topic: nullableEnum(GUIDANCE_TOPICS),
    wants_updates: { type: "boolean" },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "type", "name", "relationship", "phone", "destination", "minutes",
          "contact_name", "category", "details", "last_seen_at", "police_reference",
          "state_code", "screen",
        ],
        properties: {
          type: { type: "string", enum: [...ACTION_TYPES] },
          name: nullableString,
          relationship: nullableEnum(RELATIONSHIPS),
          phone: nullableString,
          destination: nullableString,
          minutes: { type: ["integer", "null"] },
          contact_name: nullableString,
          category: nullableEnum(CATEGORIES),
          details: nullableString,
          last_seen_at: nullableString,
          police_reference: nullableString,
          state_code: nullableEnum(STATE_CODES),
          screen: nullableEnum(SCREENS),
        },
      },
    },
  },
};

// ── request ──────────────────────────────────────────────────────────────────

/** Accepts { messages, locale } and ignores locale and any other unknown top-level key. */
export function parseRequest(
  body: unknown,
): { ok: true; messages: ChatMessage[] } | { ok: false; error: string } {
  if (!isRecord(body) || !Array.isArray(body.messages)) return fail("messages must be a list");
  const list = body.messages;
  if (list.length === 0) return fail("messages is empty");
  if (list.length > MAX_MESSAGES) return fail(`at most ${MAX_MESSAGES} messages`);
  const messages: ChatMessage[] = [];
  let total = 0;
  for (const m of list) {
    if (!isRecord(m) || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string") {
      return fail("each message needs a role of user or assistant and a text");
    }
    if (m.text.trim() === "") return fail("a message is blank");
    const max = m.role === "user" ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    if (m.text.length > max) return fail(`a ${m.role} message is over ${max} characters`);
    total += m.text.length;
    if (total > MAX_TOTAL_CHARS) return fail(`the messages are over ${MAX_TOTAL_CHARS} characters in total`);
    messages.push({ role: m.role, text: m.text });
  }
  if (messages[messages.length - 1].role !== "user") return fail("the last message must be from the user");
  return { ok: true, messages };
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

// ── reply ────────────────────────────────────────────────────────────────────

/**
 * Validates Claude's raw JSON into a ModelReply, or null when it is unusable.
 *
 * `userText` is ALL of the user's own messages in the request, joined with a
 * line break ("\n") by the caller (a line break never joins two digit runs, so
 * numbers cannot combine across messages). It is not just the last message:
 * a number typed earlier in the chat may be used later.
 *
 * Number clean-up (Claude must never invent a number a user might dial), done by
 * the shared finder in phoneNumbers.ts, on the text and on every action string:
 *  - a phone number or emergency code the user did not type becomes
 *    "[number removed]" in `text`, no other word changes, and the 112 card is
 *    added so the user still has a number to call;
 *  - in action strings such a number is deleted;
 *  - dates, money, times, coordinates, counts, units and 112 itself are untouched.
 * Strings are cleaned first and capped afterwards, so a cap cannot leave a stub.
 */
export function parseReply(raw: string, userText: string): ModelReply | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const typed = typedNumbers(userText);
  let marked = false;
  const text = clean(data.text, MAX_TEXT, (s) => {
    const out = scrubNumbers(s, typed, "mark");
    marked = out !== s;
    return out;
  });
  if (text === null) return null;
  if (typeof data.immediate_danger !== "boolean") return null;

  const actions: MikeAction[] = [];
  for (const a of Array.isArray(data.actions) ? data.actions : []) {
    const action = parseAction(a, typed);
    if (action) actions.push(action);
  }

  return {
    language: oneOf(data.language, LANGUAGES) ?? "en",
    text,
    immediate_danger: data.immediate_danger,
    guidance_topic: oneOf(data.guidance_topic, GUIDANCE_TOPICS),
    wants_updates: data.wants_updates === true,
    actions: capActions(actions, marked),
  };
}

/**
 * At most 3 actions, but a returned show_sos is never lost to the cap, and neither
 * is the 112 helpline, which is added here when a number was marked in the text.
 */
function capActions(actions: MikeAction[], needs112: boolean): MikeAction[] {
  const keep: MikeAction[] = actions.filter((a) => a.type === "show_sos").slice(0, 1);
  if (needs112) {
    keep.push(actions.find((a) => a.type === "show_helpline" && a.state_code === null) ??
      { type: "show_helpline", state_code: null });
  }
  const capped = actions.slice(0, MAX_ACTIONS);
  const missing = keep.filter((a) => !capped.includes(a));
  while (capped.length + missing.length > MAX_ACTIONS) {
    capped.splice(capped.findLastIndex((a) => !keep.includes(a)), 1);
  }
  return [...capped, ...missing];
}

/** A free-text field: untyped numbers removed (with no mark left behind), then capped. */
function field(v: unknown, max: number, typed: Typed): string | null {
  return clean(v, max, (s) => scrubNumbers(s, typed, "remove"));
}

function parseAction(a: unknown, typed: Typed): MikeAction | null {
  if (!isRecord(a)) return null;
  switch (a.type) {
    case "add_contact": {
      const name = field(a.name, MAX_NAME, typed);
      if (name === null) return null;
      return {
        type: "add_contact", name,
        relationship: oneOf(typeof a.relationship === "string" ? a.relationship.trim() : null, RELATIONSHIPS),
        phone: keptPhone(a.phone, typed),
      };
    }
    case "start_check_in": {
      const destination = field(a.destination, MAX_PLACE, typed);
      if (destination === null) return null;
      const m = a.minutes;
      const minutes = typeof m === "number" && Number.isInteger(m) &&
          m >= MIN_CHECK_IN_MINUTES && m <= MAX_CHECK_IN_MINUTES
        ? m
        : null;
      return { type: "start_check_in", destination, minutes };
    }
    case "share_trip":
      return { type: "share_trip", contact_name: field(a.contact_name, MAX_NAME, typed) };
    case "draft_report": {
      const category = oneOf(a.category, CATEGORIES);
      const details = field(a.details, MAX_DETAILS, typed);
      if (category === null || details === null) return null;
      return {
        type: "draft_report", category, details,
        last_seen_at: field(a.last_seen_at, MAX_SHORT, typed),
        police_reference: keptReference(a.police_reference, typed),
      };
    }
    case "show_helpline": {
      if (a.state_code === null) return { type: "show_helpline", state_code: null };
      if (typeof a.state_code !== "string") return null;
      const code = a.state_code.trim().toUpperCase();
      if (code === "") return { type: "show_helpline", state_code: null };
      // An unknown code is dropped: showing 112 for it would hide the mistake.
      return STATE_CODES.includes(code) ? { type: "show_helpline", state_code: code } : null;
    }
    case "open_screen": {
      const screen = oneOf(a.screen, SCREENS);
      return screen === null ? null : { type: "open_screen", screen };
    }
    case "show_sos":
      return { type: "show_sos" };
    default:
      return null;
  }
}

/**
 * The chat shows SOS and 112 only when a message needs them, and this is what
 * makes them appear. Danger (immediate_danger, or the model offering SOS at all)
 * always gives both, once each, first; the cap of 3 applies after them.
 */
export function applyDangerGuard(reply: ModelReply): ModelReply {
  const isHelpline112 = (a: MikeAction) => a.type === "show_helpline" && a.state_code === null;
  const danger = reply.immediate_danger || reply.actions.some((a) => a.type === "show_sos");
  if (!danger) return reply;
  const rest = reply.actions.filter((a) => a.type !== "show_sos" && !isHelpline112(a));
  const actions: MikeAction[] = [{ type: "show_helpline", state_code: null }, { type: "show_sos" }, ...rest];
  return { ...reply, immediate_danger: true, actions: actions.slice(0, MAX_ACTIONS) };
}

// ── phone handling ───────────────────────────────────────────────────────────

/** A contact number is kept, in one normal form, only when the user typed that whole number. */
function keptPhone(value: unknown, typed: Typed): string | null {
  const phone = clean(value, 60);
  if (phone === null) return null;
  const key = singleNumberKey(phone);
  return key !== null && typed.keys.has(key) ? key : null;
}

/** A police reference is not a phone number: kept only if it is, as a whole token, in the user's own words. */
function keptReference(value: unknown, typed: Typed): string | null {
  const ref = clean(value, MAX_SHORT);
  if (ref === null) return null;
  return typedReference(ref, typed) ? ref : null;
}

// ── small helpers ────────────────────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Trimmed string, optionally cleaned, then capped at `max`; null when not a string or blank. */
function clean(v: unknown, max: number, fix?: (s: string) => string): string | null {
  if (typeof v !== "string") return null;
  let t = v.trim();
  if (fix) t = fix(t).trim(); // clean first, then cap
  if (t.length > max) t = withoutCutMark(t.slice(0, max)).trim();
  return t === "" ? null : t;
}

/** Drops a NUMBER_REMOVED mark that the length cap cut in half. */
function withoutCutMark(t: string): string {
  const i = t.lastIndexOf("[");
  const tail = t.slice(i);
  return i >= 0 && tail !== NUMBER_REMOVED && NUMBER_REMOVED.startsWith(tail) ? t.slice(0, i) : t;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? v as T : null;
}
