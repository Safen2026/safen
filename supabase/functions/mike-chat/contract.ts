// The reply contract for Mike. Claude returns one JSON reply per message in
// REPLY_SCHEMA; nothing runs until the user taps, so there are no tool calls.
// parseReply and applyDangerGuard are the safety gate: the app only ever sees a
// ModelReply that has passed through them. Mike prepares actions; the user confirms.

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
export const MAX_ASSISTANT_CHARS = 4000;
export const MAX_ACTIONS = 3;
export const MIN_CHECK_IN_MINUTES = 1;
export const MAX_CHECK_IN_MINUTES = 43200; // 30 days

// Caps on strings that reach the app, so one huge field cannot get through.
const MAX_TEXT = 2000;
const MAX_NAME = 80; // contact names
const MAX_PLACE = 200; // check-in destination
const MAX_DETAILS = 1000; // draft report details
const MAX_SHORT = 100; // last_seen_at, police_reference

// ── enums ────────────────────────────────────────────────────────────────────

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
const nullableEnum = (values: readonly string[]) => ({ type: ["string", "null"], enum: [...values, null] });

export const REPLY_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["text", "immediate_danger", "guidance_topic", "wants_updates", "actions"],
  properties: {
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
  for (const m of list) {
    if (!isRecord(m) || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string") {
      return fail("each message needs a role of user or assistant and a text");
    }
    if (m.text.trim() === "") return fail("a message is blank");
    const max = m.role === "user" ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    if (m.text.length > max) return fail(`a ${m.role} message is over ${max} characters`);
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
 * `userText` is ALL of the user's own messages in the request joined together,
 * not just the last one: a number typed earlier in the chat may be used later.
 *
 * Text clean-up rule (Claude must never invent a number a user might dial):
 *  - A Nigerian phone number in `text` ("0803 123 4567", "0803-123-4567",
 *    "+234 803 123 4567", "2348031234567") is replaced by "112" unless the same
 *    number (compared as its 10 national digits) appears in `userText`.
 *  - A 3-digit number (other than 112) within four words after call, dial, phone
 *    or text ("call 911", "call the police on 199") is replaced by "112" unless
 *    it appears as a standalone number in `userText`. A unit word right after it
 *    (people, naira, km, minutes, pm...) means it is a count, so it is kept.
 *  - Everything else (amounts like ₦199 or $911, years, times, dates, distances,
 *    counts, and 112 itself) is left alone.
 */
export function parseReply(raw: string, userText: string): ModelReply | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const rawText = clean(data.text, MAX_TEXT);
  if (rawText === null) return null;
  if (typeof data.immediate_danger !== "boolean") return null;

  const typed = typedNumbers(userText);
  const actions: MikeAction[] = [];
  for (const a of Array.isArray(data.actions) ? data.actions : []) {
    const action = parseAction(a, typed);
    if (action) actions.push(action);
  }

  return {
    text: scrubText(rawText, typed),
    immediate_danger: data.immediate_danger,
    guidance_topic: oneOf(data.guidance_topic, GUIDANCE_TOPICS),
    wants_updates: data.wants_updates === true,
    actions: actions.slice(0, MAX_ACTIONS),
  };
}

function parseAction(a: unknown, typed: TypedNumbers): MikeAction | null {
  if (!isRecord(a)) return null;
  switch (a.type) {
    case "add_contact": {
      const name = clean(a.name, MAX_NAME);
      if (name === null) return null;
      return {
        type: "add_contact", name,
        relationship: oneOf(typeof a.relationship === "string" ? a.relationship.trim() : null, RELATIONSHIPS),
        phone: keptPhone(a.phone, typed),
      };
    }
    case "start_check_in": {
      const destination = clean(a.destination, MAX_PLACE);
      if (destination === null) return null;
      const m = a.minutes;
      const minutes = typeof m === "number" && Number.isInteger(m) &&
          m >= MIN_CHECK_IN_MINUTES && m <= MAX_CHECK_IN_MINUTES
        ? m
        : null;
      return { type: "start_check_in", destination, minutes };
    }
    case "share_trip":
      return { type: "share_trip", contact_name: clean(a.contact_name, MAX_NAME) };
    case "draft_report": {
      const category = oneOf(a.category, CATEGORIES);
      const details = clean(a.details, MAX_DETAILS);
      if (category === null || details === null) return null;
      return {
        type: "draft_report", category, details,
        last_seen_at: clean(a.last_seen_at, MAX_SHORT),
        police_reference: clean(a.police_reference, MAX_SHORT),
      };
    }
    case "show_helpline": {
      const code = clean(a.state_code, 2)?.toUpperCase() ?? null;
      if (code === null) return { type: "show_helpline", state_code: null };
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

/** Danger replies must always offer a way out: 112, SOS or guidance. */
export function applyDangerGuard(reply: ModelReply): ModelReply {
  if (!reply.immediate_danger) return reply;
  const covered = reply.guidance_topic !== null || reply.actions.some((a) =>
    a.type === "show_sos" || (a.type === "show_helpline" && a.state_code === null)
  );
  if (covered) return reply;
  const actions: MikeAction[] = [
    { type: "show_helpline", state_code: null },
    { type: "show_sos" },
    ...reply.actions,
  ];
  return { ...reply, actions: actions.slice(0, MAX_ACTIONS) };
}

// ── phone handling ───────────────────────────────────────────────────────────

// Long form: 0803..., +234..., 234... with optional spaces or hyphens.
const LONG_PHONE = /(?<![\d₦$.,])(?:\+?234|0)[\s-]?[789]\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)/g;
// Short form: a 3-digit number shortly after call/dial/phone/text, not followed by a unit.
const SHORT_AFTER_VERB = new RegExp(
  "\\b(call|dial|phone|text)\\b((?:\\s+[A-Za-z']+){0,4}?\\s*:?\\s+)(\\d{3})(?!\\d|[.,]\\d)" +
    "(?!\\s*(?:%|naira|km|kilomet|met|m\\b|min|hour|hr|day|week|month|year|people|persons?|times|reports?|items?|am\\b|pm\\b))",
  "gi",
);
const STANDALONE_SHORT = /(?<![\d₦$#.,])\d{3}(?![\d]|[.,]\d)/g;

interface TypedNumbers { national: Set<string>; short: Set<string> }

/** Ten national digits of a Nigerian number, or null if it is not one. */
function nationalDigits(s: string): string | null {
  let d = s.replace(/\D/g, "");
  if (d.startsWith("234") && d.length === 13) d = d.slice(3);
  else if (d.startsWith("0") && d.length === 11) d = d.slice(1);
  return /^[789]\d{9}$/.test(d) ? d : null;
}

function typedNumbers(userText: string): TypedNumbers {
  const national = new Set<string>();
  for (const m of userText.matchAll(LONG_PHONE)) {
    const n = nationalDigits(m[0]);
    if (n) national.add(n);
  }
  return { national, short: new Set(userText.match(STANDALONE_SHORT) ?? []) };
}

function keptPhone(value: unknown, typed: TypedNumbers): string | null {
  const phone = clean(value, 20);
  if (phone === null) return null;
  const n = nationalDigits(phone);
  return n !== null && typed.national.has(n) ? phone : null;
}

function scrubText(text: string, typed: TypedNumbers): string {
  return text
    .replace(LONG_PHONE, (m) => {
      const n = nationalDigits(m);
      return n !== null && typed.national.has(n) ? m : "112";
    })
    .replace(SHORT_AFTER_VERB, (m, verb: string, gap: string, num: string) =>
      num === "112" || typed.short.has(num) ? m : `${verb}${gap}112`);
}

// ── small helpers ────────────────────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Trimmed string capped at `max`, or null when not a string or blank. */
function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, max).trim();
  return t === "" ? null : t;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? v as T : null;
}
