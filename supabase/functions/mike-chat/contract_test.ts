import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  applyDangerGuard, parseReply, parseRequest, REPLY_SCHEMA, STATE_CODES,
  type ModelReply,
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
  bad({ messages: [{ role: "assistant", text: "x".repeat(4001) }, { role: "user", text: "ok" }] });
});

Deno.test("parseRequest accepts the limits exactly", () => {
  const twelve = msgs(12).map((m, i) => ({ ...m, role: i % 2 === 0 ? "assistant" : "user" }));
  assertEquals(parseRequest({ messages: twelve }).ok, true);
  assertEquals(parseRequest({ messages: [{ role: "user", text: "x".repeat(1000) }] }).ok, true);
  assertEquals(
    parseRequest({ messages: [{ role: "assistant", text: "x".repeat(4000) }, { role: "user", text: "k" }] }).ok,
    true,
  );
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
  assertEquals(phoneOf("+2348031234567", "add Ada 08031234567"), "+2348031234567");
  assertEquals(phoneOf("08031234567", "add Ada +234 803 123 4567"), "08031234567");
  assertEquals(phoneOf("2348031234567", "add Ada 0803-123-4567"), "2348031234567");
  assertEquals(phoneOf("08031234567", "add Ada 08031234568"), null);
  assertEquals(phoneOf("12345", "12345"), null);
});

// ── parseReply: text clean-up ────────────────────────────────────────────────

Deno.test("phone numbers in text that the user did not type become 112", () => {
  for (const n of [
    "08031234567", "0803 123 4567", "0803-123-4567", "+234 803 123 4567",
    "+2348031234567", "2348031234567",
  ]) {
    assertEquals(textOf(`Reach the police on ${n} now.`), "Reach the police on 112 now.", n);
  }
});

Deno.test("a number the user typed may appear in the reply", () => {
  assertEquals(textOf("I saved 0803 123 4567.", "her number is 08031234567"), "I saved 0803 123 4567.");
  assertEquals(textOf("Call +2348031234567 now", "08031234567"), "Call +2348031234567 now");
  assertEquals(textOf("Call 199 now", "is 199 the police?"), "Call 199 now");
});

Deno.test("short emergency numbers after call, dial, phone or text become 112", () => {
  assertEquals(textOf("Please call 911 now."), "Please call 112 now.");
  assertEquals(textOf("Dial 199."), "Dial 112.");
  assertEquals(textOf("You can phone 767 for help"), "You can phone 112 for help");
  assertEquals(textOf("Text 767 to report"), "Text 112 to report");
  assertEquals(textOf("Call the police on 199 right away"), "Call the police on 112 right away");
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
  text: "t", immediate_danger: true, guidance_topic: null, wants_updates: false, actions: [], ...over,
});

Deno.test("danger without SOS, 112 helpline or guidance gains both, placed first", () => {
  const out = applyDangerGuard(base({ actions: [{ type: "open_screen", screen: "contacts" }] }));
  assertEquals(out.actions, [
    { type: "show_helpline", state_code: null },
    { type: "show_sos" },
    { type: "open_screen", screen: "contacts" },
  ]);
});

Deno.test("danger guard leaves safe replies unchanged", () => {
  const withSos = base({ actions: [{ type: "show_sos" }] });
  const withHelpline = base({ actions: [{ type: "show_helpline", state_code: null }] });
  const withTopic = base({ guidance_topic: "robbery" });
  const calm = base({ immediate_danger: false });
  for (const r of [withSos, withHelpline, withTopic, calm]) assertEquals(applyDangerGuard(r), r);
});

Deno.test("a state helpline alone does not satisfy the guard", () => {
  const out = applyDangerGuard(base({ actions: [{ type: "show_helpline", state_code: "LA" }] }));
  assertEquals(out.actions[0], { type: "show_helpline", state_code: null });
  assertEquals(out.actions[1], { type: "show_sos" });
  assert(out.actions.length <= 3);
});

// ── REPLY_SCHEMA obeys Claude's structured-output rules ─────────────────────

const BANNED = ["oneOf", "not", "minimum", "maximum", "minLength", "maxLength", "minItems", "$ref", "$defs", "definitions"];
type Node = Record<string, unknown>;

function walk(node: unknown, path: string, problems: string[], count: { nullable: number }) {
  if (Array.isArray(node)) { node.forEach((n, i) => walk(n, `${path}[${i}]`, problems, count)); return; }
  if (node === null || typeof node !== "object") return;
  const o = node as Node;
  for (const k of BANNED) if (k in o) problems.push(`${path}: banned keyword ${k}`);
  if ("maxItems" in o && (o.maxItems as number) > 1) problems.push(`${path}: maxItems above 1`);
  if ("anyOf" in o && ("type" in o || "properties" in o)) problems.push(`${path}: anyOf beside type or properties`);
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

Deno.test("the schema walker catches violations", () => {
  const problems: string[] = [];
  walk({ type: "object", properties: { a: { type: "string", minLength: 1 } }, required: [] }, "$", problems, { nullable: 0 });
  assert(problems.length >= 3);
});
