import { assertEquals } from "jsr:@std/assert@1";
import { scrubNumbers, typedNumbers } from "./phoneNumbers.ts";
import { REALISTIC_REPLIES } from "./realistic_replies_fixture.ts";

const mark = (text: string, user = "") => scrubNumbers(text, typedNumbers(user), "mark");
const remove = (text: string, user = "") => scrubNumbers(text, typedNumbers(user), "remove");

/** Cases are written as the reply itself, with <<...>> around each number that must be marked. */
const plain = (c: string) => c.replace(/<<(.*?)>>/g, "$1");
const marked = (c: string) => c.replace(/<<(.*?)>>/g, "[number removed]");
function check(cases: string[], user = "") {
  const wrong = cases.filter((c) => mark(plain(c), user) !== marked(c))
    .map((c) => ({ want: marked(c), got: mark(plain(c), user) }));
  assertEquals(wrong, []);
}

// ── realistic replies ────────────────────────────────────────────────────────

/** The fixture replies that do contain an invented number. All the others must not change. */
const REALISTIC_MARKED = [
  "You can add up to 5 emergency contacts. Go to Contacts, tap Add, and type the number, for example <<0803 000 0000>>.",
  "The FRSC toll-free line is <<122>>. You can also call 112.",
  "FRSC is on <<122>> and the police are on <<199>>. 112 reaches all of them.",
  "In Lagos, dial <<767>> or 112. Both are free.",
  "<<911>> is the American number. In Nigeria, dial 112.",
  "In Nigeria the number is 112, not <<911>> or <<999>>.",
  "Don't call <<911>>, it is an American number. Call 112.",
  "No, <<911>> is not the emergency number in Nigeria. It is 112.",
  "112 replaced <<199>>, so call 112.",
  "The old number <<199>> no longer works. Call 112.",
  "Your contact <<0803 123 4567>> is saved. Call 112 in an emergency.",
  "Call the police station on <<0803 123 4567>> or 112.",
];

Deno.test("168 realistic replies: only the invented numbers change", () => {
  assertEquals(REALISTIC_REPLIES.length, 168);
  const expected = new Map(REALISTIC_MARKED.map((c) => [plain(c), c]));
  for (const k of expected.keys()) assertEquals(REALISTIC_REPLIES.includes(k), true, k);
  check(REALISTIC_REPLIES.map((r) => expected.get(r) ?? r));
});

// ── long numbers ─────────────────────────────────────────────────────────────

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

Deno.test("every long phone format is marked whole", () => {
  check(LONG.flatMap((n) => [`Reach them on <<${n}>> now.`, `Reach them on <<${n}>>.`]));
});

Deno.test("long numbers beside punctuation, dates, list markers, ratios and counts", () => {
  check([
    "Numbers:<<08031234567>>,<<08098765432>>",
    "Tel.<<08031234567>>",
    "Email them.<<08031234567>>",
    "Call (<<08031234567>>) today",
    "Mum: <<0803 123 4567>>\nDad: <<0809 876 5432>>",
    "Order <<09012345678>>",
    "<<234 800 123 4567>> naira",
    "case number <<0803 123 4567>>",
    "It is 5. <<08031234567>> is the number",
    "Call 112/<<08031234567>>",
    "Call <<199>>/<<08031234567>>",
    "Call 1.<<08031234567>>",
    "Call 1)<<08031234567>>",
    "Call <<08031234567>> - 24 hours",
    "<<08031234567>> 5 km away",
    "Call <<08031234567>> (24/7)",
    "1. Call <<08031234567>> 2. Call <<08098765432>>",
    "<<08098765432>> <<08031234567>>",
    "mum <<08031234567>> / <<08098765432>>",
    "21/12/2026 <<08031234567>>",
    "21/12/2026 - <<08031234567>>",
    "Call <<08031234567>> on 21/12/2026",
    "<<08031234567>> 24/7",
    "<<08031234567>> - 2 kids",
    "acct <<1234 0803 123 4567>>",
    "Call 112 24/7 or <<08031234567>>",
    "Call <<0803 123 4567>> on 21/12/2026 at 10:30",
    "Call <<1 800 555 0199>>",
    "Phone number: <<01-234-5678>> (Lagos)",
    "Call <<0803 123 4567>> ext 22",
    "Pay 5000 naira to <<0803 123 4567>>",
    "Call 112 now.\n\nThen <<08031234567>>",
  ]);
});

Deno.test("7-digit local numbers are marked whole where a code would be", () => {
  check([
    "Call <<461 0000>>",
    "Call <<4610000>>",
    "Call the station on <<461 0000>>.",
    "Contact the police station on <<461 0000>>.",
    "Contact them on <<4610000>>.",
    "Police: <<461 0000>>",
    "The station line is <<4610000>>",
    "The market made 4610000 naira.",
    "Police: 2500000 naira was stolen",
  ]);
  check(["Call 461 0000 now", "The station line is 4610000"], "the station is 461-0000");
});

Deno.test("dates, money, times and coordinates are not phone numbers", () => {
  check([
    "21-12-2026", "01/12/2026", "2026-12-21 14:30", "09-12-2026 10:30", "On 12/05/2026 it happened.",
    "It costs ₦10,000,000 now", "Send N5000000 today", "Pay ₦1,199 or $911.", "Send ₦08031234567",
    "Meet at 17:30 or 09:30.", "Lagos is at 6.5244, 3.3792 and 9.0765 7.3986 here",
    "Since 2026 this changed.", "About 0.5 km", "Version 2.0.1", "Your 12-digit ID 123456789012 is fine",
  ]);
});

// ── numbers the user typed ───────────────────────────────────────────────────

Deno.test("a number the user typed stays, in any format and with any spelling in the reply", () => {
  for (const u of [
    "08031234567", "0803.123.4567", "0803 1234 567", "0803 12 34 567", "(0803) 123 4567",
    "0803\u2013123\u2013" + "4567", "0803  123  4567", "+234 (0) 803 123 4567", "+23408031234567",
    "8031234567", "her number.08031234567", "08098765432,08031234567",
    "1. 08031234567", "08098765432 08031234567", "mum 08031234567 / 08098765432",
    "08031234567/08098765432", "21/12/2026 08031234567", "08031234567 24/7", "08031234567 - 2 kids",
  ]) check(["I saved 0803 123 4567.", "I saved +234 (0) 803 123 4567."], u);
});

Deno.test("a typed number does not license a longer or merged number", () => {
  for (const u of [
    "0803 123 4567 890", "0803 123 4567 1", "acct 1234 0803 123 4567", "ref 12-0803-123-4567",
    "ref-08031234567-99", "0803\n1234567", "080312345678", "908031234567", "2348031234567890",
    "0803 123\n4567",
  ]) check(["I saved <<08031234567>>."], u);
});

Deno.test("a code the user typed may stay", () => {
  check(["Call 199 now", "Call 199 or <<767>>"], "is 199 the police?");
  check(["Call 9-1-1", "Call 911"], "what is 9 1 1");
  check(["Dial *347*767# now"], "should I dial *347*767#?");
});

// ── emergency and service codes ──────────────────────────────────────────────

Deno.test("a known code is marked when its own sentence has a contact, agency or helpline word", () => {
  check([
    "Reach the police on <<199>>", "Contact the police on <<199>>", "Contact <<911>>", "reach <<122>>",
    "Ring <<199>>", "Try <<199>>", "Use <<199>> for the police", "Get help on <<999>>", "SMS <<767>>",
    "calling <<199>> helps", "You can be calling <<911>>", "Dialling <<999>>", "Dialing <<999>>",
    "Phoning <<199>>", "call FRSC on <<122>>", "Text <<767>> to report", "CALL <<911>> NOW",
    "Police: <<199>>", "The police number is <<199>>", "The emergency line is <<767>>",
    "Emergency line <<767>>", "Ambulance <<199>>", "<<999>> is the number",
    "dial <<199>> or <<767>>", "Dial <<199>>, <<767>> or <<122>>", "Call 112 or <<199>>",
    "Call 112 or <<767>> in Lagos", "Dial 112/<<199>>", "Call <<199>>. Or dial <<767>>.",
    "Call the Federal Road Safety Corps on <<122>>", "Call the police emergency response team on <<199>>",
    "Call the police (<<199>>) or the FRSC (<<122>>).", "Call <<199>> on 21/12/2026 at 5 pm",
    "Police helpline <<199>> day and night", "The number is <<199>> day or night",
    "Police <<199>> calls are free", "Fire: <<199>>", "NEMA <<199>>", "LASEMA: <<767>>",
    "Safety corps: <<122>>", "NSCDC <<199>>", "Call <<199>>: they will help",
    "Emergency: <<767>>, or text <<199>>.", "Police: <<199>>; Fire: <<767>>",
    "Emergency numbers: <<199>> | <<767>> | <<122>>",
  ]);
});

Deno.test("codes in markup, quotes, split digits, words and USSD strings", () => {
  check([
    "Call **<<199>>**", "Call (<<199>>)", "Call the police (<<199>>)", 'Call "<<199>>"', "Call #<<199>>",
    "call *<<199>>*", "call <<*199#>>", "Dial <<*347*767#>>", "Call the police now - <<199>>",
    "Call them immediately, <<199>>", "Call `<<199>>`", "Call [<<199>>](tel:<<199>>)",
    "Call <<9-1-1>>", "Call <<9 1 1>>", "Call <<1-9-9>>", "Call <<7-6-7>>", "Call <<1 2 2>>",
    "dial <<1 9 9>>", "Call <<9 9 9>> now",
    "call <<nine one one>>", "Call <<Nine-One-One>> now", "Call <<triple nine>>", "Call <<nine eleven>>",
    "Call <<\uFF11\uFF19\uFF19>>", "Call\u00a0<<199>>", "Call <<1\u200b99>>",
    "Dial *347*112# to check.", "Use *737# to check your balance", "Meet at 9 1 1 Main Street",
  ]);
});

Deno.test("a word after the code does not hide it", () => {
  check([
    "Call <<911>> report the fire", "Call <<911>> reporting a fire", "Call <<911>> people will help",
    "Call <<911>> metropolitan police", "Call <<911>> minutes count", "Call <<911>> hours a day",
    "Call <<911>> daytime", "Call <<911>> weekdays",
  ]);
});

Deno.test("a known code leading the sentence after a contact word or 112 is marked", () => {
  check([
    "Dial 112. In Lagos, <<767>> works too.",
    "You can call 112. <<767>> also works in Lagos.",
    "Call 112 first. If it fails, <<199>> or <<767>> may work.",
    "Call 112. Or <<199>>.",
    "Call <<199>>\n<<767>>",
    "Emergency numbers:\n- <<199>>\n- <<767>>",
  ]);
});

Deno.test("any other short number is marked only when attached to a contact or helpline word", () => {
  check([
    "Call <<113>>", "Call <<116>>", "Call <<333>>", "Dial <<444>>.", "Text <<627>>", "Call NAPTIP on <<627>>",
    "Text <<6272>> to report", "Call <<6232>>", "Call <<12345>>", "Call 112 or text <<599>> for help",
    "Report trafficking by calling <<627>>.", "Try calling <<116>> for child abuse cases.",
    "You can reach them by dialling <<333>>.", "The helpline is <<6232>>", "NAPTIP's number is <<627>>",
    "Call NCDC (<<6232>>)", "NAPTIP: <<627>>", "Text SAFE to <<3000>>",
    "The market has 627 shops.", "It opened in 2015, police say.",
  ]);
});

Deno.test("advice for or against a number keeps every other word", () => {
  check([
    "<<911>> does not work in Nigeria, so call 112.",
    "The US number <<911>> does not work here.",
    "Do not dial <<911>> in Nigeria, dial 112.",
    "Nigeria doesn't use 911. Call 112.",
    "Stop calling <<911>>. It is 112 in Nigeria.",
    "<<911>> is an American number. Call 112.",
    "Forget 911. Call 112.",
    "Never use <<199>>, call 112",
    "If 112 does not work, call <<199>>.",
    "Call 112 now. If 112 does not work, call <<199>>.",
    "Don't call 112 or <<199>>.",
    "Call <<199>> and do not move him",
    "Call the police on <<199>> and do not go back inside.",
    "Call <<122>> but don't stand on the road.",
    "Dial <<767>> and never go back in.",
    "If <<199>> doesn't answer, call <<767>>",
    "Call <<911>> if he isn't breathing.",
    "The police are on <<199>>, not <<911>>.",
  ]);
});

Deno.test("amounts, counts, units, places, IDs and buses are left alone", () => {
  check([
    "Call me in 120 seconds", "Call me in 911 seconds", "Your phone has 100 percent battery",
    "Your phone has 128 GB", "Your phone costs 500 dollars", "Your phone costs 999 dollars",
    "text of 160 characters", "A text can have 160 characters", "Text 160 chars",
    "Call from room 204", "Call at gate 305", "Call from flat 101", "Call block 204",
    "Text me at house 911", "Call the shop at number 122 Allen Avenue", "Text about the 199 bus",
    "Call your 100 contacts", "Call the 100 volunteers", "Phone 100 friends", "Call 200 residents",
    "Call 122 residents", "Call 99 or 1999", "Call 199 people to the meeting", "Call ₦199", "Call $911",
    "Call N199", "Call 199 naira", "Call 911 dollars", "Dial 1,199 now", "Call 3.199 today",
    "It is 911 metres away, about 767 km.", "There were 199 people and 767 reports.",
    "Call me at 5 pm or 17:30.", "Call 112 now.", "Call 1999 people", "Call 19",
    "I count 199 steps", "Call the 767 bus", "Phone has 999 messages",
    "The police arrested 119 suspects", "Police rescued 123 victims",
    "The police station is at 123, Awolowo Road", "Emergency responders treated 122 patients",
    "Case number 123", "Police Act section 123", "Your emergency kit needs 110 ml of water",
    "Call 112 24/7", "Call 12.5 km away", "Call 105 km", "Call 110 km", "Call 200 miles", "Call 500 naira",
    "Order #199 shipped; call support", "Rate is 199 per hour; call us", "Order 767 items; call us",
    "Call 200 level coordinators first.", "The year had 199 days and 767 hours", "You earn 199 naira",
  ]);
});

// Realistic replies written after the rules passed; these are the ones that failed.
Deno.test("own realistic replies", () => {
  check([
    "You can reach the Rapid Response Squad at <<767>> any time.",
    "Call your contact at 1930, and again at 2030 if nobody answers.",
    "Your check-in number 123 was completed at 6:10 pm.",
    "A crowd of 110 is outside the police station. Stay away until 5 pm.",
  ]);
});

// ── round 4: first-aid amounts, and codes beside 112 ─────────────────────────

Deno.test("first-aid amounts are never marked", () => {
  check([
    "If the bottom number is 120 or higher, call 112 now.",
    "Go to hospital if the top number is 160 or more, or the bottom number is 110 or more.",
    "Call 112 if the top number is 180 or the bottom number is 110.",
    "A normal blood pressure is around 120 over 80. Go to hospital if the first number is 180 or above.",
    "If the reading is over 180, or the lower number is over 110, go to hospital now.",
    "If the number is 300 or above on her glucose meter, take her to hospital.",
    "If the number is 300 on her glucose meter, take her to hospital.",
    "Check her blood sugar again. If the number is 300, call 112.",
    "Call 112 and push at 110 bpm until help comes.",
    "Aim for 110/min and call 112 on speaker.",
    "Call 112 if the water is 110 cm deep and rising.",
    "The river rose 122 cm overnight, and emergency workers are moving families out.",
    "Call 112 on speaker and aim for 110.",
    "Call 112 if her heart rate goes past 110 and stays there.",
    "Call 112 if her lower reading is 110 or more.",
    "The hospital gave a reading of 110 over 70, which is normal.",
  ]);
});

Deno.test("a listed code used as an amount beside 112 is left alone", () => {
  check([
    "Call 112 if his pulse is 122 at rest.",
    "Call 112 if her pulse stays at 110 for long.",
    "112 will ask for his pulse, so tell them it is 122 bpm.",
    "Call 112 if his blood pressure is 199 over 110.",
    "Call 112 if his blood pressure is 199/110.",
    "Call 112 if her blood pressure is 160/110 mmHg.",
    "Call 112 if her blood sugar is 123 mg/dL and she is drowsy.",
    "Call 112 if his sugar reading is 110 or less and he is shaking.",
    "Keep going at 110 a minute until 112 sends someone.",
    "While 112 is on the line, push 110 times a minute.",
    "Tell 112 the wound is 110 mm long.",
    "Tell 112 the water is 122 cm deep.",
    "Tell 112 you are 110 metres from the bridge.",
    "Tell 112 the accident is 122 km from Abuja.",
    "112 may take 119 minutes to reach you on that road.",
    "112 is free, but the taxi is ₦767 and the bus is 199 naira.",
    "Tell 112 there are 119 people in the hall.",
    "112 got 123 reports about the flood.",
    "112 gets 123 calls a day in this area.",
    "Tell 112 the oven was at 110 degrees.",
    "Call 112 if his pulse climbs. It's 110 now.",
    "Call 112. Her pulse is 122.",
    "Call 112. The hospital has 110 beds.",
    "The police station has 122 on duty tonight.",
    "If the first reading is 199 and the second is 122, call 112.",
    "Call 112 if his heart rate is up to 122 and he is sweating.",
  ]);
});

Deno.test("\"the number is\" about a service is still marked", () => {
  check([
    "The number is <<199>>.", "The police number is <<199>>.", "The number is <<199>> for the police.",
    "If her blood sugar is high, call the hospital. The number is <<199>>.",
  ]);
});

Deno.test("a known code beside 112, or offered in the next sentence, is marked", () => {
  check([
    "112 and <<767>> both work in Lagos.",
    "Both 112 and <<767>> are free in Lagos.",
    "Use 112 or <<767>> in Lagos.",
    "Lagos State runs <<767>> as well as 112.",
    "Call 112. You can also use <<767>> in Lagos.",
    "Call 112. Lagos also has <<767>>.",
    "If 112 doesn't go through, <<767>> is the backup in Lagos.",
    "Use <<199>> if 112 fails.",
    "Call 112. For road crashes, it's <<122>>.",
    "112 and <<199>> are both free from any network.",
    "Call 112 first. The other option in Lagos is <<767>>.",
    "You can use 112 or <<911>>.",
    "Use <<999>> or 112.",
    // named only to say it is wrong here: harmless, and left as written
    "Nigeria uses 112, not 911.",
  ]);
});

Deno.test("a number after \"on\" and an agency is marked", () => {
  check([
    "NCDC is on <<6232>>.", "NAPTIP is on <<627>>.", "Report it to NAPTIP on <<627>>",
    "Speak to NAPTIP on <<627>>", "Talk to NCDC free on <<6232>>.", "Try the station on <<461 0000>>.",
  ]);
});

// ── action strings: remove, never insert 112 or a mark, tidy ─────────────────

Deno.test("remove mode deletes untyped numbers and tidies the spacing", () => {
  const rows: [string, string, string][] = [
    ["Police 08099999999", "", "Police"],
    ["Station, call 08099999999", "", "Station, call"],
    ["08099999999", "", ""],
    ["Call police on 08099999999 or 199", "", "Call police"],
    ["Ada 08031234567", "ada 0803 123 4567", "Ada 08031234567"],
    ["Ada (08099999999) Obi", "", "Ada Obi"],
    ["Call 08031234567 - 24 hours", "", "Call - 24 hours"],
    ["Call 112/08031234567", "", "Call 112"],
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
    "9 ".repeat(n / 2), "call 1".repeat(n / 6), ")1(".repeat(n / 3), "0800CALLNOW ".repeat(n / 12),
    "call " + "199 or ".repeat(n / 7), "*199".repeat(n / 4), "\n".repeat(n), ". ".repeat(n / 2),
    " ".repeat(n), "call the ".repeat(n / 9) + "on 627",
  ];
  for (const s of inputs) {
    const t0 = performance.now();
    mark(s, s.slice(0, 1000));
    remove(s);
    const ms = performance.now() - t0;
    if (ms > 3000) throw new Error(`${ms.toFixed(0)}ms on ${JSON.stringify(s.slice(0, 20))}`);
  }
});
