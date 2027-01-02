// The last check on Mike's words when someone is in danger. The model sometimes adds a
// safety or medical step of its own ("stay where people dey") although the prompt forbids
// it. Approved steps live on the emergency cards, so here only known kinds of sentence
// stay and the rest are dropped. This is a pattern check, not a guarantee: a step that is
// worded in a new way beside SOS or 112 could still get through.

/** Used when nothing that is left points to help. Approved by Georgie. Plain in English and Pidgin. */
export const DANGER_LINE = "Swipe SOS or call 112 now.";

const HELP = /\bSOS\b|\b112\b/i;

/** Statements that may stay: SOS and 112, the card, what Mike can't do, the accept condition, updates, silence. */
const ALLOWED: RegExp[] = [
  HELP,
  /\bcards?\b/i,
  /\b(?:I|Mike)\s+(?:can't|cannot|can not|no fit|no dey|am not able)\b/i,
  /\baccept(?:s|ed)?\b/i,
  /\b(?:updates?|reports?)\b|\bno mean\b|\bdoesn't mean\b/i,
  /\b(?:no|don't|do not) (?:talk|speak)\b|\b(?:keep|stay) quiet\b/i,
  /\b(?:vibrates?|record|recording)\b/i,
  /^(?:I'm |I am |I dey )?(?:so |very )?sorry\b[^,]*$/i,
];

/** Moving, hiding, confronting: never from the model, even beside SOS or in a question. */
const ADVICE =
  /\b(?:stay(?! quiet)|remain|hide|run|move|leave|lock|waka|walk|drive|enter|avoid|fight|shout|scream|pretend|go (?:to|into|inside|outside|where|near|anywhere)|get (?:out|inside|away))\b/i;
/** Treatment and watching over someone. Asking about it is fine, telling is not. */
const MEDICAL =
  /\b(?:breath\w*|bleed\w*|wound|cpr|chest|pulse|worse|water|medicine|drug|tablet|lay|lie|sit|keep (?:am|him|her|them|your)|give (?:am|him|her|them))\b/i;

function keep(sentence: string): boolean {
  if (ADVICE.test(sentence)) return false;
  if (sentence.endsWith("?")) return true;
  return !MEDICAL.test(sentence) && ALLOWED.some((p) => p.test(sentence));
}

/** Mike's danger reply with any step of its own removed. Always points to SOS or 112. */
export function safeDangerText(text: string): string {
  const kept = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s !== "" && keep(s));
  if (!kept.some((s) => HELP.test(s))) kept.unshift(DANGER_LINE);
  return kept.join(" ");
}
