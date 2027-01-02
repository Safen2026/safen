import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  applyDangerGuard, MAX_ASSISTANT_CHARS, MAX_MESSAGES, MAX_TOTAL_CHARS, MAX_USER_CHARS, type MikeAction, type ModelReply, parseReply,
  parseRequest, REPLY_SCHEMA, STATE_CODES, UPDATE_NOTES,
} from "./contract.ts";

// ── helpers ──────────────────────────────────────────────────────────────────

/** A flat action as Claude returns it: every field present, unused ones null. */
function flat(over: Record<string, unknown>) {
  return {
    type: "show_sos", name: null, relationship: null, phone: null,
    destination: null, minutes: null, contact_name: null, category: null,
    details: null, last_seen_at: null, police_reference: null,
    state_code: null, screen: null, ...over,
  };
}

function reply(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    text: "Okay.", immediate_danger: false, guidance_topic: null,
    wants_updates: false, actions: [], ...over,
  });
}

function textOf(text: string, userText = ""): string {
  return parseReply(reply({ text }), userText)!.text;
}

const msgs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "hi" }));

// ── parseRequest ─────────────────────────────────────────────────────────────

Deno.test("parseRequest accepts a valid body and ignores locale and unknown keys", () => {
  const r = parseRequest({ messages: [{ role: "user", text: "hello" }], locale: "en", extra: 1 });
  assertEquals(r, { ok: true, messages: [{ role: "user", text: "hello" }] });
});

Deno.test("parseRequest rejects bad bodies", () => {
  const bad = (b: unknown) => assertEquals(parseRequest(b).ok, false);
  bad(null);
  bad("x");
  bad({});
  bad({ messages: [] });
  bad({ messages: msgs(13).slice(0, 13) });
  bad({ messages: [{ role: "system", text: "x" }] });
  bad({ messages: [{ role: "user", text: 5 }] });
  bad({ messages: [{ role: "user", text: "a" }, { role: "assistant", text: "b" }] });
  bad({ messages: [{ role: "user", text: "x".repeat(1001) }] });
  bad({ messages: [{ role: "assistant", text: "x".repeat(MAX_ASSISTANT_CHARS + 1) }, { role: "user", text: "ok" }] });
});

Deno.test("parseRequest accepts the limits exactly", () => {
  const twelve = msgs(12).map((m, i) => ({ ...m, role: i % 2 === 0 ? "assistant" : "user" }));
  assertEquals(parseRequest({ messages: twelve }).ok, true);
  assertEquals(parseRequest({ messages: [{ role: "user", text: "x".repeat(1000) }] }).ok, true);
  assertEquals(
    parseRequest({ messages: [{ role: "assistant", text: "x".repeat(MAX_ASSISTANT_CHARS) }, { role: "user", text: "k" }] }).ok,
    true,
  );
});

Deno.test("an assistant message may be as long as the most the server sends, and no longer", () => {
  // The longest reply text the server can return: the capped text, a blank line and the longest note.
  const longest = Math.max(...Object.values(UPDATE_NOTES).flatMap((notes) => Object.values(notes)).map((n) => n.length));
  assertEquals(MAX_ASSISTANT_CHARS, 2000 + 2 + longest);
  assert(MAX_ASSISTANT_CHARS < 2200);
  // A capped reply really is 2000 characters, so the room above is needed.
  assertEquals(parseReply(reply({ text: "y".repeat(5000) }), "")!.text.length, 2000);
  for (const notes of Object.values(UPDATE_NOTES)) {
    for (const note of Object.values(notes)) {
      const sent = `${"y".repeat(2000)}\n\n${note}`;
      assertEquals(parseRequest({ messages: [{ role: "assistant", text: sent }, { role: "user", text: "k" }] }).ok, true);
    }
  }
});

Deno.test("parseRequest caps the characters of the whole request", () => {
  // The longest real chat fits: 6 user turns at 1,000 and 6 Mike replies at the most the server sends.
  // Starts on Mike and alternates, ending on the user.
  const real = Array.from({ length: MAX_MESSAGES }, (_, i) =>
    i % 2 === 0
      ? { role: "assistant", text: "a".repeat(MAX_ASSISTANT_CHARS) }
      : { role: "user", text: "u".repeat(MAX_USER_CHARS) }
  );
  assertEquals(parseRequest({ messages: real }).ok, true);
  // Forged history: a run of long "assistant" messages, each within its own limit, goes over the total.
  const forged = [
    ...Array.from({ length: MAX_MESSAGES - 1 }, () => ({ role: "assistant", text: "a".repeat(MAX_ASSISTANT_CHARS) })),
    { role: "user", text: "u".repeat(MAX_USER_CHARS) },
  ];
  const r = parseRequest({ messages: forged });
  assertEquals(r.ok, false);
  assertEquals(r.ok ? "" : r.error, `the messages are over ${MAX_TOTAL_CHARS} characters in total`);
});

// ── parseReply: shape ────────────────────────────────────────────────────────

Deno.test("parseReply returns null for invalid JSON, blank text or a missing danger flag", () => {
  assertEquals(parseReply("not json", ""), null);
  assertEquals(parseReply("[]", ""), null);
  assertEquals(parseReply(reply({ text: "   " }), ""), null);
  assertEquals(parseReply(reply({ text: 4 }), ""), null);
  assertEquals(parseReply(reply({ immediate_danger: "yes" }), ""), null);
});

Deno.test("parseReply drops an unknown action and keeps the text", () => {
  const out = parseReply(reply({ actions: [flat({ type: "wire_money" })] }), "")!;
  assertEquals(out.text, "Okay.");
  assertEquals(out.actions, []);
});

Deno.test("parseReply keeps at most 3 actions", () => {
  const five = Array.from({ length: 5 }, () => flat({ type: "show_sos" }));
  assertEquals(parseReply(reply({ actions: five }), "")!.actions.length, 3);
});

Deno.test("parseReply trims strings and treats blank optional strings as null", () => {
  const out = parseReply(reply({
    text: "  Hi  ",
    actions: [flat({ type: "add_contact", name: "  Ada ", relationship: " ", phone: "" })],
  }), "")!;
  assertEquals(out.text, "Hi");
  assertEquals(out.actions[0], { type: "add_contact", name: "Ada", relationship: null, phone: null });
});

Deno.test("add_contact with a blank name and draft_report with blank details are dropped", () => {
  const out = parseReply(reply({
    actions: [
      flat({ type: "add_contact", name: "  " }),
      flat({ type: "draft_report", category: "fire", details: " " }),
      flat({ type: "show_sos" }),
    ],
  }), "")!;
  assertEquals(out.actions, [{ type: "show_sos" }]);
});

Deno.test("an unknown relationship becomes null; a valid one is kept", () => {
  const a = parseReply(reply({ actions: [flat({ type: "add_contact", name: "A", relationship: "Boss" })] }), "")!;
  const b = parseReply(reply({ actions: [flat({ type: "add_contact", name: "A", relationship: "Parent" })] }), "")!;
  assertEquals((a.actions[0] as { relationship: unknown }).relationship, null);
  assertEquals((b.actions[0] as { relationship: unknown }).relationship, "Parent");
});

Deno.test("guidance_topic outside the list becomes null", () => {
  assertEquals(parseReply(reply({ guidance_topic: "volcano" }), "")!.guidance_topic, null);
  assertEquals(parseReply(reply({ guidance_topic: "fire" }), "")!.guidance_topic, "fire");
});

Deno.test("check-in minutes outside 1 to 43200 become null; blank destination drops the action", () => {
  const m = (minutes: unknown) =>
    (parseReply(reply({ actions: [flat({ type: "start_check_in", destination: "Home", minutes })] }), "")!
      .actions[0] as { minutes: number | null }).minutes;
  assertEquals(m(0), null);
  assertEquals(m(43201), null);
  assertEquals(m(-5), null);
  assertEquals(m(2.5), null);
  assertEquals(m(1), 1);
  assertEquals(m(43200), 43200);
  assertEquals(m(null), null);
  const out = parseReply(reply({ actions: [flat({ type: "start_check_in", destination: " ", minutes: 30 })] }), "")!;
  assertEquals(out.actions, []);
});

Deno.test("share_trip, open_screen and draft_report are validated", () => {
  const out = parseReply(reply({
    actions: [
      flat({ type: "share_trip", contact_name: " Mum " }),
      flat({ type: "open_screen", screen: "helplines" }),
      flat({ type: "open_screen", screen: "settings" }),
      flat({ type: "draft_report", category: "medical", details: " man collapsed ", last_seen_at: "" }),
    ],
  }), "")!;
  assertEquals(out.actions, [
    { type: "share_trip", contact_name: "Mum" },
    { type: "open_screen", screen: "helplines" },
    { type: "draft_report", category: "medical", details: "man collapsed", last_seen_at: null, police_reference: null },
  ]);
  const bad = parseReply(reply({ actions: [flat({ type: "draft_report", category: "noise", details: "x" })] }), "")!;
  assertEquals(bad.actions, []);
});

Deno.test("huge strings are capped", () => {
  const out = parseReply(reply({
    text: "a".repeat(5000),
    actions: [flat({ type: "draft_report", category: "fire", details: "d".repeat(9000) })],
  }), "")!;
  assertEquals(out.text.length, 2000);
  assertEquals((out.actions[0] as { details: string }).details.length, 1000);
});

// ── parseReply: state codes ──────────────────────────────────────────────────

Deno.test("an unknown state code is dropped rather than shown as 112; null means 112", () => {
  const out = parseReply(reply({
    actions: [
      flat({ type: "show_helpline", state_code: "ZZ" }),
      flat({ type: "show_helpline", state_code: "la" }),
      flat({ type: "show_helpline", state_code: null }),
    ],
  }), "")!;
  assertEquals(out.actions, [
    { type: "show_helpline", state_code: "LA" },
    { type: "show_helpline", state_code: null },
  ]);
});

Deno.test("STATE_CODES has 37 unique two-letter codes", () => {
  assertEquals(STATE_CODES.length, 37);
  assertEquals(new Set(STATE_CODES).size, 37);
});

// ── parseReply: contact phone ────────────────────────────────────────────────

Deno.test("an invented contact number is removed", () => {
  const raw = reply({ actions: [flat({ type: "add_contact", name: "Sister", phone: "08031234567" })] });
  const out = parseReply(raw, "I want my sister to know if I'm in trouble")!;
  assertEquals(out.actions[0], { type: "add_contact", name: "Sister", relationship: null, phone: null });
});

Deno.test("a contact number is kept when the user typed it, in any common format", () => {
  const phoneOf = (modelPhone: string, userText: string) =>
    (parseReply(reply({ actions: [flat({ type: "add_contact", name: "A", phone: modelPhone })] }), userText)!
      .actions[0] as { phone: string | null }).phone;
  assertEquals(phoneOf("08031234567", "add Ada 0803 123 4567"), "08031234567");
  assertEquals(phoneOf("+2348031234567", "add Ada 08031234567"), "08031234567");
  assertEquals(phoneOf("08031234567", "add Ada +234 803 123 4567"), "08031234567");
  assertEquals(phoneOf("2348031234567", "add Ada 0803-123-4567"), "08031234567");
  assertEquals(phoneOf("08031234567", "add Ada 08031234568"), null);
  assertEquals(phoneOf("12345", "12345"), null);
});

// ── parseReply: text clean-up ────────────────────────────────────────────────

Deno.test("phone numbers in text that the user did not type are marked", () => {
  for (const n of [
    "08031234567", "0803 123 4567", "0803-123-4567", "+234 803 123 4567",
    "+2348031234567", "2348031234567",
  ]) {
    assertEquals(textOf(`Reach the police on ${n} now.`), "Reach the police on [number removed] now.", n);
  }
});

Deno.test("a number the user typed may appear in the reply", () => {
  assertEquals(textOf("I saved 0803 123 4567.", "her number is 08031234567"), "I saved 0803 123 4567.");
  assertEquals(textOf("Call +2348031234567 now", "08031234567"), "Call +2348031234567 now");
  assertEquals(textOf("Call 199 now", "is 199 the police?"), "Call 199 now");
});

Deno.test("short emergency numbers after call, dial, phone or text are marked", () => {
  assertEquals(textOf("Please call 911 now."), "Please call [number removed] now.");
  assertEquals(textOf("Dial 199."), "Dial [number removed].");
  assertEquals(textOf("You can phone 767 for help"), "You can phone [number removed] for help");
  assertEquals(textOf("Text 767 to report"), "Text [number removed] to report");
  assertEquals(textOf("Call the police on 199 right away"), "Call the police on [number removed] right away");
});

Deno.test("amounts, years, times, dates, distances and counts are untouched", () => {
  for (const t of [
    "It costs ₦199 at the shop.",
    "Since 2026 this changed.",
    "Call me at 5 pm or 17:30.",
    "On 12/05/2026 it happened.",
    "It is 911 metres away, about 767 km.",
    "There were 199 people and 767 reports.",
    "Call 199 people to the meeting",
    "Pay ₦1,199 or $911.",
    "You earn 199 naira",
  ]) {
    assertEquals(textOf(t), t, t);
  }
});

Deno.test("112 stays as it is", () => {
  assertEquals(textOf("Call 112 now."), "Call 112 now.");
});

// ── applyDangerGuard ─────────────────────────────────────────────────────────

const base = (over: Partial<ModelReply>): ModelReply => ({
  language: "en", text: "t", immediate_danger: true, guidance_topic: null, wants_updates: false, actions: [], ...over,
});

const H112: MikeAction = { type: "show_helpline", state_code: null };
const SOS: MikeAction = { type: "show_sos" };
const SCREEN: MikeAction = { type: "open_screen", screen: "contacts" };

Deno.test("danger without SOS or 112 gains both, placed first", () => {
  const out = applyDangerGuard(base({ actions: [SCREEN] }));
  assertEquals(out.actions, [H112, SOS, SCREEN]);
  assertEquals(out.immediate_danger, true);
});

Deno.test("danger with a guidance topic still gets both", () => {
  assertEquals(applyDangerGuard(base({ guidance_topic: "robbery" })).actions, [H112, SOS]);
});

Deno.test("danger with only SOS, or only 112, gets the other one", () => {
  assertEquals(applyDangerGuard(base({ actions: [SOS] })).actions, [H112, SOS]);
  assertEquals(applyDangerGuard(base({ actions: [H112] })).actions, [H112, SOS]);
  assertEquals(applyDangerGuard(base({ actions: [SOS, SCREEN] })).actions, [H112, SOS, SCREEN]);
});

Deno.test("duplicates collapse to one 112 and one SOS", () => {
  const out = applyDangerGuard(base({ actions: [SOS, H112, SOS, H112, SCREEN] }));
  assertEquals(out.actions, [H112, SOS, SCREEN]);
});

Deno.test("a state helpline does not count as 112", () => {
  const lagos: MikeAction = { type: "show_helpline", state_code: "LA" };
  assertEquals(applyDangerGuard(base({ actions: [lagos] })).actions, [H112, SOS, lagos]);
});

Deno.test("the cap of 3 applies after SOS and 112", () => {
  const three: MikeAction[] = [
    SCREEN, { type: "open_screen", screen: "report" }, { type: "open_screen", screen: "updates" },
  ];
  assertEquals(applyDangerGuard(base({ actions: three })).actions, [H112, SOS, SCREEN]);
  assertEquals(applyDangerGuard(base({ actions: [...three, SOS] })).actions, [H112, SOS, SCREEN]);
});

Deno.test("a reply that offers SOS counts as danger", () => {
  const out = applyDangerGuard(base({ immediate_danger: false, actions: [SOS] }));
  assertEquals(out.immediate_danger, true);
  assertEquals(out.actions, [H112, SOS]);
});

Deno.test("a calm reply is returned unchanged", () => {
  const calm = base({ immediate_danger: false, actions: [SCREEN, H112] });
  assertEquals(applyDangerGuard(calm), calm);
  const noActions = base({ immediate_danger: false, guidance_topic: "fire" });
  assertEquals(applyDangerGuard(noActions), noActions);
});

// ── REPLY_SCHEMA obeys Claude's structured-output rules ─────────────────────

const BANNED = [
  "oneOf", "not", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems",
  "$ref", "$defs", "definitions",
];
type Node = Record<string, unknown>;

function walk(node: unknown, path: string, problems: string[], count: { nullable: number }) {
  if (Array.isArray(node)) { node.forEach((n, i) => walk(n, `${path}[${i}]`, problems, count)); return; }
  if (node === null || typeof node !== "object") return;
  const o = node as Node;
  for (const k of BANNED) if (k in o) problems.push(`${path}: banned keyword ${k}`);
  if ("anyOf" in o && ("type" in o || "properties" in o)) problems.push(`${path}: anyOf beside type or properties`);
  // Claude answers 400 to an enum beside a list of types: "Enum value ... does not match declared type".
  if (Array.isArray(o.type) && "enum" in o) problems.push(`${path}: enum beside a list of types`);
  if (Array.isArray(o.type) && o.type.includes("null")) count.nullable++;
  if (Array.isArray(o.anyOf) && o.anyOf.some((a) => (a as Node)?.type === "null")) count.nullable++;
  const isObject = o.type === "object";
  if (isObject) {
    if (o.additionalProperties !== false) problems.push(`${path}: additionalProperties must be false`);
    const props = Object.keys((o.properties ?? {}) as Node).sort();
    const req = [...((o.required ?? []) as string[])].sort();
    if (JSON.stringify(props) !== JSON.stringify(req)) problems.push(`${path}: required must list every property`);
  }
  for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, problems, count);
}

Deno.test("REPLY_SCHEMA stays within Claude structured-output limits", () => {
  const problems: string[] = [];
  const count = { nullable: 0 };
  walk(REPLY_SCHEMA, "$", problems, count);
  assertEquals(problems, []);
  assert(count.nullable <= 16, `nullable fields: ${count.nullable}`);
  assertEquals(count.nullable, 13);
});

Deno.test("the schema walker catches an enum beside a list of types", () => {
  const problems: string[] = [];
  walk({ type: ["string", "null"], enum: ["a", null] }, "$", problems, { nullable: 0 });
  assertEquals(problems, ["$: enum beside a list of types"]);
});

Deno.test("the schema walker catches violations", () => {
  const problems: string[] = [];
  walk({ type: "object", properties: { a: { type: "string", minLength: 1 } }, required: [] }, "$", problems, { nullable: 0 });
  assert(problems.length >= 3);
});

// ── fix round 1 ──────────────────────────────────────────────────────────────

const contactPhone = (modelPhone: string, userText: string) =>
  (parseReply(reply({ actions: [flat({ type: "add_contact", name: "A", phone: modelPhone })] }), userText)!
    .actions[0] as { phone: string | null }).phone;

Deno.test("a typed contact number is kept in any format the user used", () => {
  for (const u of [
    "0803.123.4567", "0803 1234 567", "0803 12 34 567", "(0803) 123 4567", "0803\u2013123\u2013" + "4567",
    "0803  123  4567", "+234 (0) 803 123 4567", "+23408031234567", "8031234567",
    "her number.08031234567", "08098765432,08031234567",
  ]) assertEquals(contactPhone("08031234567", u), "08031234567", u);
  assertEquals(contactPhone("+234 (0) 803 123 4567", "08031234567"), "08031234567");
});

Deno.test("a contact number is not kept when the user's digits are only part of a longer number", () => {
  for (const u of [
    "0803 123 4567 890", "0803 123 4567 1", "acct 1234 0803 123 4567", "ref 12-0803-123-4567",
    "ref-08031234567-99", "0803\n1234567",
  ]) assertEquals(contactPhone("08031234567", u), null, u);
});

Deno.test("a kept contact number comes back in one clean form", () => {
  assertEquals(contactPhone("call 0803 123 4567 x", "0803 123 4567"), "08031234567");
  assertEquals(contactPhone("0803 123 4567 (mum)", "0803 123 4567"), "08031234567");
  assertEquals(contactPhone("+44 20 7946 0958", "+44 20 7946 0958"), "+442079460958");
  assertEquals(contactPhone("08031234567 or 08098765432", "08031234567"), null);
});

Deno.test("numbers the user did not type are removed from action strings, never replaced by 112", () => {
  const out = parseReply(reply({
    actions: [
      flat({ type: "add_contact", name: "Police 08099999999" }),
      flat({ type: "start_check_in", destination: "Station, call 08099999999", minutes: 10 }),
      flat({ type: "share_trip", contact_name: "08099999999" }),
    ],
  }), "")!;
  assertEquals(out.actions, [
    { type: "add_contact", name: "Police", relationship: null, phone: null },
    { type: "start_check_in", destination: "Station, call", minutes: 10 },
    { type: "share_trip", contact_name: null },
  ]);
  const report = parseReply(reply({
    actions: [
      flat({
        type: "draft_report", category: "security", details: "Call police on 08099999999 or 199",
        last_seen_at: "08099999999", police_reference: "08099999999",
      }),
    ],
  }), "")!;
  assertEquals(report.actions, [
    { type: "draft_report", category: "security", details: "Call police", last_seen_at: null, police_reference: null },
  ]);
});

Deno.test("an action whose required field is only a number is dropped", () => {
  const out = parseReply(reply({
    actions: [
      flat({ type: "add_contact", name: "08099999999" }),
      flat({ type: "start_check_in", destination: "0809 999 9999" }),
      flat({ type: "draft_report", category: "fire", details: "+234 809 999 9999" }),
    ],
  }), "")!;
  assertEquals(out.actions, []);
});

Deno.test("a number the user typed may stay in an action string", () => {
  const out = parseReply(reply({
    actions: [flat({ type: "add_contact", name: "Ada 08031234567" })],
  }), "Ada is 0803 123 4567")!;
  assertEquals((out.actions[0] as { name: string }).name, "Ada 08031234567");
});

Deno.test("police_reference is kept only when it is in the user's own words", () => {
  const ref = (v: string, user: string) =>
    (parseReply(reply({
      actions: [flat({ type: "draft_report", category: "missing_person", details: "x", police_reference: v })],
    }), user)!.actions[0] as { police_reference: string | null }).police_reference;
  assertEquals(ref("FIO/123/45", "the ref is fio/123/45 ok"), "FIO/123/45");
  assertEquals(ref("FIO 123", "ref fio123"), "FIO 123");
  assertEquals(ref("FIO/999", "the ref is fio/123/45"), null);
  assertEquals(ref("FIO/999", ""), null);
});

Deno.test("state_code is compared whole, not cut to two letters", () => {
  const act = (state_code: unknown) =>
    parseReply(reply({ actions: [flat({ type: "show_helpline", state_code })] }), "")!.actions;
  assertEquals(act("BAYELSA"), []);
  assertEquals(act("LAX"), []);
  assertEquals(act(5), []);
  assertEquals(act({}), []);
  assertEquals(act(["LA"]), []);
  assertEquals(act("  la "), [{ type: "show_helpline", state_code: "LA" }]);
  assertEquals(act(null), [{ type: "show_helpline", state_code: null }]);
  assertEquals(act(""), [{ type: "show_helpline", state_code: null }]);
});

Deno.test("text is cleaned before it is capped, so no number stub survives the cap", () => {
  for (const pad of [1980, 1985, 1988, 1990, 1992, 1995, 1999]) {
    const out = parseReply(reply({ text: "a".repeat(pad) + " 08099999999 bbb" }), "")!;
    assertEquals(/\d/.test(out.text.replace(/112/g, "")), false, `pad ${pad}: ${out.text.slice(-20)}`);
    assert(out.text.length <= 2000);
  }
});

Deno.test("text keeps its line breaks and punctuation around replaced numbers", () => {
  const out = parseReply(reply({ text: "Mum: 0803 123 4567\n\n- Dad: 0809 876 5432!" }), "")!;
  assertEquals(out.text, "Mum: [number removed]\n\n- Dad: [number removed]!");
});

Deno.test("messages are joined with a line break so numbers cannot merge across messages", () => {
  const out = parseReply(reply({ actions: [flat({ type: "add_contact", name: "A", phone: "08031234567" })] }),
    "0803 123\n4567")!;
  assertEquals((out.actions[0] as { phone: unknown }).phone, null);
});

// ── fix round 2 ──────────────────────────────────────────────────────────────

Deno.test("a typed contact number matches inside lists, pairs, dates and ratios", () => {
  for (const u of [
    "1. 08031234567", "08098765432 08031234567", "mum 08031234567 / 08098765432",
    "08031234567/08098765432", "21/12/2026 08031234567", "08031234567 24/7", "08031234567 - 2 kids",
  ]) assertEquals(contactPhone("08031234567", u), "08031234567", u);
});

Deno.test("show_sos beyond the third action survives the cap, through parseReply and the guard", () => {
  const out = applyDangerGuard(parseReply(reply({
    immediate_danger: false,
    actions: [
      flat({ type: "open_screen", screen: "contacts" }),
      flat({ type: "open_screen", screen: "report" }),
      flat({ type: "open_screen", screen: "updates" }),
      flat({ type: "show_sos" }),
    ],
  }), "")!);
  assertEquals(out.immediate_danger, true);
  assertEquals(out.actions[0], { type: "show_helpline", state_code: null });
  assertEquals(out.actions[1], { type: "show_sos" });
  assert(out.actions.length <= 3);
});

Deno.test("police_reference must match as a whole token, not a substring", () => {
  const ref = (v: string, user: string) =>
    (parseReply(reply({
      actions: [flat({ type: "draft_report", category: "missing_person", details: "x", police_reference: v })],
    }), user)!.actions[0] as { police_reference: string | null }).police_reference;
  assertEquals(ref("1", "room 12"), null);
  assertEquals(ref("1", "ref 1 please"), "1");
  assertEquals(ref("FIO/123", "it is FIO/1234"), null);
  assertEquals(ref("123", "fio/123"), "123");
  assertEquals(ref("FIO 123", "fio123"), "FIO 123");
});

// ── fix round 3: a marked number always brings the 112 card ──────────────────

const HELP = flat({ type: "show_helpline", state_code: null });
const screen = (name: string) => flat({ type: "open_screen", screen: name });
const actionsOf = (text: string, actions: unknown[], user = "") =>
  parseReply(reply({ text, actions }), user)!.actions;

Deno.test("a marked number adds the 112 helpline once; a clean text or a typed number does not", () => {
  assertEquals(actionsOf("Call 199.", []), [H112]);
  assertEquals(actionsOf("Call 199.", [HELP]), [H112]);
  assertEquals(actionsOf("Call 199.", [flat({ type: "show_helpline", state_code: "LA" })]), [
    { type: "show_helpline", state_code: "LA" }, H112,
  ]);
  assertEquals(actionsOf("  Call 112 if he is not breathing. ", []), []);
  assertEquals(actionsOf("Call 08031234567.", [], "it is 0803 123 4567"), []);
  // Only `text` counts: a number deleted from an action string leaves nothing to explain.
  assertEquals(actionsOf("Okay.", [flat({ type: "add_contact", name: "Ada 08031234567" })]).length, 1);
});

Deno.test("within the cap of 3, SOS and the added 112 card win over other actions", () => {
  const three = [screen("contacts"), screen("report"), screen("updates")];
  assertEquals(actionsOf("Call 199.", three), [SCREEN, { type: "open_screen", screen: "report" }, H112]);
  const both = actionsOf("Call 199.", [...three, flat({ type: "show_sos" })]);
  assertEquals(both.length, 3);
  assert(both.some((a) => a.type === "show_sos"));
  assert(both.some((a) => a.type === "show_helpline" && a.state_code === null));
  const late = actionsOf("Call 199.", [flat({ type: "show_sos" }), ...three, HELP]);
  assertEquals(late, [SOS, SCREEN, H112]);
});

Deno.test("a reply that is only an invented number is kept as the mark", () => {
  assertEquals(textOf("08031234567"), "[number removed]");
});

Deno.test("the length cap never leaves half a mark", () => {
  for (let pad = 1975; pad <= 2000; pad++) {
    const t = textOf("a".repeat(pad) + " 08099999999 bbb");
    assert(t.length <= 2000);
    assertEquals(/\[[^\]]*$/.test(t), false, t.slice(-20));
  }
});

// ── language ─────────────────────────────────────────────────────────────────

Deno.test("parseReply keeps pcm, and falls back to en when the language is missing or unknown", () => {
  assertEquals(parseReply(reply({ language: "pcm" }), "")!.language, "pcm");
  assertEquals(parseReply(reply({ language: "en" }), "")!.language, "en");
  for (const language of [undefined, null, "yo", "PIDGIN", 4]) {
    assertEquals(parseReply(reply({ language }), "")!.language, "en");
  }
});

Deno.test("REPLY_SCHEMA asks for the language first, so it is chosen before the text is written", () => {
  const props = REPLY_SCHEMA.properties as Record<string, { enum?: string[] }>;
  assertEquals(Object.keys(props)[0], "language");
  assertEquals(props.language.enum, ["en", "pcm"]);
});
