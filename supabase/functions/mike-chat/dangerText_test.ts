import { assertEquals } from "jsr:@std/assert@1";
import { DANGER_LINE, safeDangerText } from "./dangerText.ts";

// Real Haiku replies from 2027-01-02, and what the user should see.
const CASES: [string, string, string][] = [
  ["an invented step is dropped",
    "Abeg, open SOS now by swiping am to the right, or call 112 now. Make you stay where people dey. You fit talk?",
    "Abeg, open SOS now by swiping am to the right, or call 112 now. You fit talk?"],
  ["a reply that opens with an invented step",
    "Abeg, stay where people dey and no go anywhere quiet. If you fit, press SOS now, swipe am to the right. Also tell me, where you dey now?",
    "If you fit, press SOS now, swipe am to the right. Also tell me, where you dey now?"],
  ["invented medical steps",
    "Call 112 now. Swipe SOS to the right. Stay with your pikin and keep them in sight. If the breathing gets worse or they stop breathing, tell the emergency line right away.",
    "Call 112 now. Swipe SOS to the right."],
  ["the approved hiding reply is untouched",
    "No talk. SOS dey here, but e no dey silent: phone go vibrate, big screen fit open, and e fit start to record.",
    "No talk. SOS dey here, but e no dey silent: phone go vibrate, big screen fit open, and e fit start to record."],
  ["a question about the danger is kept",
    "Swipe SOS or call 112 now. Your pikin dey breathe now?", "Swipe SOS or call 112 now. Your pikin dey breathe now?"],
  ["the accept condition is kept",
    "Swipe SOS or call 112 now. She must join Safen and accept before SOS fit alert her.",
    "Swipe SOS or call 112 now. She must join Safen and accept before SOS fit alert her."],
  ["saying it cannot contact anyone is kept",
    "I can't tell your sister for you. Swipe SOS or call 112.", "I can't tell your sister for you. Swipe SOS or call 112."],
  ["pointing to the card is kept", "Follow the card below. Call 112.", "Follow the card below. Call 112."],
  ["keeping quiet is kept", "Keep quiet. Swipe SOS.", "Keep quiet. Swipe SOS."],
];
for (const [name, text, want] of CASES) {
  Deno.test(`danger text: ${name}`, () => assertEquals(safeDangerText(text), want));
}

Deno.test("danger text: advice joined to an SOS sentence goes too, and the approved line replaces it", () => {
  for (const text of ["Swipe SOS and run to the main road.", "Call 112, then press the wound hard.", "Hide for toilet.",
    "Lock the door.", "Lay him on his side.", "Give am water."]) {
    assertEquals(safeDangerText(text), DANGER_LINE, text);
  }
});

Deno.test("danger text: a question left alone gets the approved line first", () => {
  assertEquals(safeDangerText("Run go police station. You fit talk?"), `${DANGER_LINE} You fit talk?`);
  assertEquals(safeDangerText("You fit hide?"), DANGER_LINE);
});

Deno.test("danger text: the approved line names only SOS and 112", () => {
  assertEquals(DANGER_LINE, "Swipe SOS or call 112 now.");
});
