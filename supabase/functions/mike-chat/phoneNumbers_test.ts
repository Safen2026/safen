import { assertEquals } from "jsr:@std/assert@1";
import { scrubNumbers, typedNumbers } from "./phoneNumbers.ts";

const replace = (text: string, user = "") => scrubNumbers(text, typedNumbers(user), "replace");
const remove = (text: string, user = "") => scrubNumbers(text, typedNumbers(user), "remove");

// ── long numbers: every one becomes 112 and leaves no digits behind ─────────

const LONG = [
  // grouping
  "08031234567", "0803 123 4567", "0803-123-4567", "0803 1234 567", "0803 12 34 567", "08 0312 34567",
  // separators
  "0803.123.4567", "0803/123/4567", "0803  123  4567", "0803 - 123 - 4567", "(0803) 123 4567",
  "(0803)123-4567", "0803\u2011123\u2011" + "4567", "0803\u2013123\u2013" + "4567",
  "0803\u200b123\u200b4567", "\uFF10\uFF18\uFF10\uFF13\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17",
  "0803\u00a0123\u00a04567", "0803\u202f123\u202f4567",
  // country code
  "+234 803 123 4567", "+234-803-123-4567", "+2348031234567", "2348031234567", "+234 (0) 803 123 4567",
  "+234(0)8031234567", "+23408031234567", "+234.803.123.4567", "(+234) 803 123 4567",
  "00234 803 123 4567", "002348031234567",
  // without the leading zero
  "803 123 4567", "8031234567",
  // landlines
  "01 234 5678", "01-2345678", "012345678", "0201 234 5678", "02012345678", "+234 1 234 5678",
  "+23412345678", "09 461 0000", "084 230 000",
  // 0700 / 0800
  "0800 1234 5678", "0800-123-45678", "0800 2255 372", "0800CALLNOW", "0800-CALL-NOW", "0800 33 33 33 33",
  "0800 123 4567", "08001234567", "0700 123 4567",
  // foreign
  "+1 202 555 0143", "+44 20 7946 0958", "+442079460958",
  // longer than any real number: still no digits left
  "0803 123 4567 890",
];

Deno.test("every long phone format is replaced whole", () => {
  for (const n of LONG) {
    assertEquals(replace(`Reach them on ${n} now.`), "Reach them on 112 now.", n);
    assertEquals(replace(`Reach them on ${n}.`), "Reach them on 112.", n);
  }
});

Deno.test("long numbers next to punctuation", () => {
  const rows: [string, string][] = [
    ["Numbers:08031234567,08098765432", "Numbers:112"],
    ["Tel.08031234567", "Tel.112"],
    ["Email them.08031234567", "Email them.112"],
    ["Call (08031234567) today", "Call (112) today"],
    ["Mum: 0803 123 4567\nDad: 0809 876 5432", "Mum: 112\nDad: 112"],
    ["Order 09012345678", "Order 112"],
    ["234 800 123 4567 naira", "112 naira"],
    ["It is 5. 08031234567 is the number", "It is 5. 112 is the number"],
  ];
  for (const [i, o] of rows) assertEquals(replace(i), o, i);
});

Deno.test("dates, money, times and coordinates are not phone numbers", () => {
  for (const t of [
    "21-12-2026", "01/12/2026", "2026-12-21 14:30", "09-12-2026 10:30", "On 12/05/2026 it happened.",
    "It costs ₦10,000,000 now", "Send N5000000 today", "Pay ₦1,199 or $911.",
    "Meet at 17:30 or 09:30.", "Lagos is at 6.5244, 3.3792 and 9.0765 7.3986 here",
    "Since 2026 this changed.", "About 0.5 km", "You earn 199 naira", "Version 2.0.1",
  ]) assertEquals(replace(t), t, t);
});

// ── numbers the user typed may stay, matched as whole numbers ───────────────

Deno.test("a number the user typed stays, in any format and with any spelling in the reply", () => {
  const typedForms = [
    "08031234567", "0803.123.4567", "0803 1234 567", "0803 12 34 567", "(0803) 123 4567",
    "0803\u2013123\u2013" + "4567", "0803  123  4567", "+234 (0) 803 123 4567", "+23408031234567",
    "8031234567", "her number.08031234567", "08098765432,08031234567",
  ];
  for (const u of typedForms) {
    assertEquals(replace("I saved 0803 123 4567.", u), "I saved 0803 123 4567.", u);
    assertEquals(replace("I saved +234 (0) 803 123 4567.", u), "I saved +234 (0) 803 123 4567.", u);
  }
});

Deno.test("a typed number does not license a longer or merged number", () => {
  const users = [
    "0803 123 4567 890", "0803 123 4567 1", "acct 1234 0803 123 4567", "ref 12-0803-123-4567",
    "ref-08031234567-99", "0803\n1234567", "080312345678", "908031234567", "2348031234567890",
    "0803 123\n4567",
  ];
  for (const u of users) assertEquals(replace("Call 08031234567 now"), "Call 112 now", u);
  for (const u of users) assertEquals(replace("Call 08031234567 now", u), "Call 112 now", u);
});

// ── short codes ──────────────────────────────────────────────────────────────

const CHANGED: [string, string][] = [
  // verbs
  ["Reach the police on 199", "Reach the police on 112"],
  ["Contact the police on 199", "Contact the police on 112"],
  ["Contact 911", "Contact 112"],
  ["reach 122", "reach 112"],
  ["Ring 199", "Ring 112"],
  ["Try 199", "Try 112"],
  ["Use 199 for the police", "Use 112 for the police"],
  ["Get help on 999", "Get help on 112"],
  ["SMS 767", "SMS 112"],
  ["calling 199 helps", "calling 112 helps"],
  ["You can be calling 911", "You can be calling 112"],
  ["Dialling 999", "Dialling 112"],
  ["Dialing 999", "Dialing 112"],
  ["Phoning 199", "Phoning 112"],
  ["Please call 911 now.", "Please call 112 now."],
  ["Dial 199.", "Dial 112."],
  ["You can phone 767 for help", "You can phone 112 for help"],
  ["Text 767 to report", "Text 112 to report"],
  ["call FRSC on 122", "call FRSC on 112"],
  ["Call the police on 199 right away", "Call the police on 112 right away"],
  // no verb, an emergency noun instead
  ["Police: 199", "Police: 112"],
  ["The police number is 199", "The police number is 112"],
  ["The emergency line is 767", "The emergency line is 112"],
  ["Emergency line 767", "Emergency line 112"],
  ["Ambulance 199", "Ambulance 112"],
  ["999 is the number", "112 is the number"],
  // several codes in one sentence
  ["dial 199 or 767", "dial 112"],
  ["Dial 199, 767 or 122", "Dial 112"],
  ["Call 112 or 199", "Call 112"],
  ["Call 112 or 767 in Lagos", "Call 112 in Lagos"],
  ["Dial 112/199", "Dial 112"],
  ["Call 199. Or dial 767.", "Call 112. Or dial 112."],
  // found by probing
  ["Order #199 shipped; call support", "Order #199 shipped; call support"],
  ["Rate is 199 per hour; call us", "Rate is 199 per hour; call us"],
  ["Call 199\n767", "Call 112\n112"],
  ["Emergency numbers:\n- 199\n- 767", "Emergency numbers:\n- 112\n- 112"],
  ["Emergency numbers: 199 | 767 | 122", "Emergency numbers: 112 | 112 | 112"],
  ["Emergency: 767, or text 199.", "Emergency: 112, or text 112."],
  ["CALL 911 NOW", "CALL 112 NOW"],
  ["Call 199 on 21/12/2026 at 5 pm", "Call 112 on 21/12/2026 at 5 pm"],
  ["Ring 199 or 767 or 122.", "Ring 112."],
  ["Call the police (199) or the FRSC (122).", "Call the police (112) or the FRSC (112)."],
  ["Call 0803 123 4567 or 0809 876 5432 now", "Call 112 now"],
  ["Pay 5000 naira to 0803 123 4567", "Pay 5000 naira to 112"],
  ["Call 199: they will help", "Call 112: they will help"],
  // long gaps
  ["Call the Federal Road Safety Corps on 122", "Call the Federal Road Safety Corps on 112"],
  ["Call the police emergency response team on 199", "Call the police emergency response team on 112"],
  // markup and punctuation
  ["Call **199**", "Call **112**"],
  ["Call (199)", "Call (112)"],
  ["Call the police (199)", "Call the police (112)"],
  ['Call "199"', 'Call "112"'],
  ["Call #199", "Call #112"],
  ["call *199*", "call *112*"],
  ["call *199#", "call 112"],
  ["Dial *347*767#", "Dial 112"],
  ["Call the police now - 199", "Call the police now - 112"],
  ["Call them immediately, 199", "Call them immediately, 112"],
  ["Call `199`", "Call `112`"],
  ["Call [199](tel:199)", "Call [112](tel:112)"],
  // split and spelled
  ["Call 9-1-1", "Call 112"],
  ["Call 9 1 1", "Call 112"],
  ["call nine one one", "call 112"],
  ["Call Nine-One-One now", "Call 112 now"],
  // unit words only count as whole words, and right after a verb the code wins
  ["Call 911 report the fire", "Call 112 report the fire"],
  ["Call 911 reporting a fire", "Call 112 reporting a fire"],
  ["Call 911 people will help", "Call 112 people will help"],
  ["Call 911 metropolitan police", "Call 112 metropolitan police"],
  ["Call 911 minutes count", "Call 112 minutes count"],
  ["Call 911 hours a day", "Call 112 hours a day"],
  ["Call 911 daytime", "Call 112 daytime"],
  ["Call 911 weekdays", "Call 112 weekdays"],
  // full-width digits and odd spaces
  ["Call \uFF11\uFF19\uFF19", "Call 112"],
  ["Call\u00a0199", "Call\u00a0112"],
  ["Call 1\u200b99", "Call 112"],
];

const KEPT = [
  "Call me in 120 seconds", "Call me in 911 seconds", "Your phone has 100 percent battery",
  "Your phone has 128 GB", "Your phone costs 500 dollars", "Your phone costs 999 dollars",
  "text of 160 characters", "A text can have 160 characters", "Text 160 chars",
  "Call from room 204", "Call at gate 305", "Call from flat 101", "Call block 204",
  "Text me at house 911", "Call the shop at number 122 Allen Avenue", "Text about the 199 bus",
  "Call your 100 contacts", "Call the 100 volunteers", "Phone 100 friends", "Call 200 residents",
  "Call 122 residents", "Use *737# to check your balance", "Send ₦08031234567", "Your 12-digit ID 123456789012 is fine",
  "Meet at 9 1 1 Main Street", "Call 99 or 1999", "Call 199 people to the meeting", "Call ₦199", "Call $911", "Call N199",
  "Call 199 naira", "Call 911 dollars", "Dial 1,199 now", "Call 3.199 today",
  "It is 911 metres away, about 767 km.", "There were 199 people and 767 reports.",
  "Call me at 5 pm or 17:30.", "Call 112 now.", "Call 1999 people", "Call 19", "Call 12345",
  "I count 199 steps", "Call the 767 bus", "Phone has 999 messages",
];

Deno.test("short emergency codes are replaced, with a cue in the same sentence", () => {
  for (const [i, o] of CHANGED) assertEquals(replace(i), o, i);
});

Deno.test("amounts, counts, units, places and buses are left alone", () => {
  for (const t of KEPT) assertEquals(replace(t), t, t);
});

Deno.test("a code the user typed may stay", () => {
  assertEquals(replace("Call 199 now", "is 199 the police?"), "Call 199 now");
  assertEquals(replace("Call 199 or 767", "199"), "Call 199 or 112");
  assertEquals(replace("Call 9-1-1", "what is 9 1 1"), "Call 9-1-1");
});

Deno.test("a code with no cue in its sentence is left alone", () => {
  assertEquals(replace("Nigeria uses 199 in some places"), "Nigeria uses 112 in some places"); // 'uses' is a cue
  assertEquals(replace("The year had 199 days and 767 hours"), "The year had 199 days and 767 hours");
});

// ── action strings: remove, never insert 112, tidy ──────────────────────────

Deno.test("remove mode deletes untyped numbers and tidies the spacing", () => {
  const rows: [string, string, string][] = [
    ["Police 08099999999", "", "Police"],
    ["Station, call 08099999999", "", "Station, call"],
    ["08099999999", "", ""],
    ["Call police on 08099999999 or 199", "", "Call police"],
    ["Ada 08031234567", "ada 0803 123 4567", "Ada 08031234567"],
    ["Ada (08099999999) Obi", "", "Ada Obi"],
    ["Seen near Allen Avenue at 5 pm", "", "Seen near Allen Avenue at 5 pm"],
    ["Seen 2 days ago, 1,500 people", "", "Seen 2 days ago, 1,500 people"],
  ];
  for (const [i, u, o] of rows) assertEquals(remove(i, u), o, i);
});

// ── speed on hostile input ───────────────────────────────────────────────────

Deno.test("hostile long input stays fast", () => {
  const n = 300_000;
  const inputs = [
    "1 ".repeat(n / 2), "0803 ".repeat(n / 5), "call ".repeat(n / 5), "(".repeat(n),
    "1-".repeat(n / 2), "0".repeat(n), "199 ".repeat(n / 4), "call 199. ".repeat(n / 10),
    "+".repeat(n), "\u200b".repeat(n), "1.".repeat(n / 2), "0800 ".repeat(n / 5),
    "9 ".repeat(n / 2), "call 1".repeat(n / 6), ")1(".repeat(n / 3),
  ];
  for (const s of inputs) {
    const t0 = performance.now();
    replace(s, s.slice(0, 1000));
    remove(s);
    const ms = performance.now() - t0;
    if (ms > 3000) throw new Error(`${ms.toFixed(0)}ms on ${JSON.stringify(s.slice(0, 20))}`);
  }
});

// ── round 2 ──────────────────────────────────────────────────────────────────

const ROUND2_CHANGED: [string, string][] = [
  // mixed runs: split into parts
  ["Call 112/08031234567", "Call 112"],
  ["Call 199/08031234567", "Call 112"],
  ["Call 1.08031234567", "Call 1.112"],
  ["Call 1)08031234567", "Call 1)112"],
  ["Call 08031234567 - 24 hours", "Call 112 - 24 hours"],
  ["08031234567 5 km away", "112 5 km away"],
  ["Call 08031234567 (24/7)", "Call 112 (24/7)"],
  ["1. Call 08031234567 2. Call 08098765432", "1. Call 112 2. Call 112"],
  ["1. 08031234567", "1. 112"],
  ["08098765432 08031234567", "112"],
  ["mum 08031234567 / 08098765432", "mum 112"],
  ["21/12/2026 08031234567", "21/12/2026 112"],
  ["08031234567 24/7", "112 24/7"],
  ["08031234567 - 2 kids", "112 - 2 kids"],
  ["acct 1234 0803 123 4567", "acct 112"],
  ["Call 461 0000", "Call 112"],
  ["Call 4610000", "Call 112"],
  ["Call 112 24/7 or 08031234567", "Call 112 24/7 or 112"],
  // short codes: a time phrase does not protect
  ["Police helpline 199 day and night", "Police helpline 112 day and night"],
  ["The number is 199 day or night", "The number is 112 day or night"],
  ["Police 199 calls are free", "Police 112 calls are free"],
  // more service words
  ["Fire: 199", "Fire: 112"],
  ["NEMA 199", "NEMA 112"],
  ["LASEMA: 767", "LASEMA: 112"],
  ["Safety corps: 122", "Safety corps: 112"],
  ["NSCDC 199", "NSCDC 112"],
  // the cue may be in another sentence, and 112 is a cue
  ["Dial 112. In Lagos, 767 works too.", "Dial 112. In Lagos, 112 works too."],
  ["You can call 112. 767 also works in Lagos.", "You can call 112. 112 also works in Lagos."],
  ["Call 112 first. If it fails, 199 or 767 may work.", "Call 112 first. If it fails, 112 may work."],
  ["Call 112. Or 199.", "Call 112. Or 112."],
  // numbers outside the known list, right after a verb
  ["Call 113", "Call 112"],
  ["Call 333", "Call 112"],
  ["Dial 444.", "Dial 112."],
  ["Text 627", "Text 112"],
  ["Call NAPTIP on 627", "Call NAPTIP on 112"],
  ["Text 6272 to report", "Text 112 to report"],
  // split digits for every known code
  ["Call 1-9-9", "Call 112"],
  ["Call 7-6-7", "Call 112"],
  ["Call 1 2 2", "Call 112"],
  ["dial 1 9 9", "dial 112"],
  ["Call 9 9 9 now", "Call 112 now"],
  // negated codes are left alone, and nothing argues against 112
  ["Do not dial 911 in Nigeria, dial 112.", "Do not dial 911 in Nigeria, dial 112."],
  ["911 does not work in Nigeria, so call 112.", "911 does not work in Nigeria, so call 112."],
  ["The US number 911 does not work here.", "The US number 911 does not work here."],
  ["Never use 199, call 112", "Never use 199, call 112"],
  ["If 112 does not work, call 199.", ""],
  ["Call 112 now. If 112 does not work, call 199.", "Call 112 now."],
  ["Don't call 112 or 199.", ""],
  ["Please do not panic and call 911", "Please do not panic and call 112"],
];

const ROUND2_KEPT = [
  "The police arrested 119 suspects", "Police rescued 123 victims",
  "The police station is at 123, Awolowo Road", "Emergency responders treated 122 patients",
  "Case number 123", "Police Act section 123", "Your emergency kit needs 110 ml of water",
  "Call 112 24/7", "Call 12.5 km away", "Call 105 km", "Call 200 miles", "Call 500 naira",
  "Call me in 911 seconds", "Order #199 shipped; call support",
];

Deno.test("round 2: mixed runs, wider cues, unknown codes, split digits and negation", () => {
  for (const [i, o] of ROUND2_CHANGED) assertEquals(replace(i), o, i);
});

Deno.test("round 2: things that must survive", () => {
  for (const t of ROUND2_KEPT) assertEquals(replace(t), t, t);
});

Deno.test("round 2: a typed number matches inside lists, pairs, dates and ratios", () => {
  const users = [
    "1. 08031234567", "08098765432 08031234567", "mum 08031234567 / 08098765432",
    "08031234567/08098765432", "21/12/2026 08031234567", "08031234567 24/7", "08031234567 - 2 kids",
  ];
  for (const u of users) {
    assertEquals(replace("I saved 08031234567.", u), "I saved 08031234567.", u);
  }
});

Deno.test("round 2: an ambiguous run is replaced in the reply and never matches typed text", () => {
  for (const u of ["0803 123 4567 890", "acct 1234 0803 123 4567", "ref-08031234567-99", "080312345678"]) {
    assertEquals(replace("I saved 08031234567.", u), "I saved 112.", u);
  }
});

Deno.test("round 2: remove mode also splits runs", () => {
  assertEquals(remove("Call 08031234567 - 24 hours"), "Call - 24 hours");
  assertEquals(remove("Call 112/08031234567"), "Call 112");
});

// Inputs from my own probing in round 2 (anything that broke was fixed first).
Deno.test("round 2: own probes", () => {
  const rows: [string, string][] = [
    ["Call 08031234567 or 112 now", "Call 112 now"],
    ["Reach 0803 123 4567 / 0809 876 5432, or 112", "Reach 112"],
    ["Police: 199; Fire: 767", "Police: 112; Fire: 112"],
    ["Dial 199 day and night. Call 112 first.", "Dial 112 day and night. Call 112 first."],
    ["Don't worry. Call 911 or 112.", "Don't worry. Call 112."],
    ["Do not use 199. Call 112.", "Do not use 199. Call 112."],
    ["Call me on 08031234567 at 5 pm", "Call me on 112 at 5 pm"],
    ["Call 0803 123 4567 on 21/12/2026 at 10:30", "Call 112 on 21/12/2026 at 10:30"],
    ["If 112 fails, dial 199 or 767.", ""],
    ["Call 112 or text 599 for help", "Call 112 or text 112 for help"],
    ["Text SAFE to 3000", "Text SAFE to 3000"],
    ["You can text 112", "You can text 112"],
    ["Visit 14 Allen Avenue. Call 199", "Visit 14 Allen Avenue. Call 112"],
    ["Order 767 items; call us", "Order 767 items; call us"],
    ["Call 1 800 555 0199", "Call 112"],
    ["Phone number: 01-234-5678 (Lagos)", "Phone number: 112 (Lagos)"],
    ["Call 0803 123 4567 ext 22", "Call 112 ext 22"],
    ["0803 123 4567 and 22 friends", "112 and 22 friends"],
    ["Call +2348031234567/+2348098765432", "Call 112"],
    ["Call 12 08031234567", "Call 112"],
    ["Call 199 is free, 767 too", "Call 112 is free, 112 too"],
    ["Call 08031234567 and 08098765432.", "Call 112."],
    ["The police are on 199, not 911.", "The police are on 112, not 911."],
    ["Call 112 now.\n\nThen 08031234567", "Call 112 now.\n\nThen 112"],
  ];
  for (const [i, o] of rows) assertEquals(replace(i), o, i);
});
