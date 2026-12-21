// One shared finder for phone numbers, used on Claude's replies AND on the
// user's own words, so both sides agree on what a number is.
//
// Pipeline:
//  1. Normalise (NFKC, zero-width characters removed, dash and space variants
//     unified), keeping a map back to the original string. The visible text only
//     changes where a number is replaced.
//  2. Split every run of digits (tolerant separators: space - . / and brackets;
//     never a comma or a line break) into tokens and label them left to right:
//       date | phone | list marker ("1." "2)") | ratio ("24/7") | known code |
//       counted ("24 hours") | other
//     A phone is complete only at an exact digit count (see phoneAt). "other"
//     tokens stuck to a phone are absorbed and make that phone ambiguous: it is
//     replaced in a reply and never matches what the user typed.
//  3. Short codes: a known code (SHORT_CODES), or a number right after a contact
//     verb, unless it is money, a unit, a count, a street/room/case/bus number or
//     negated ("do not dial 911", "911 does not work").
//  4. Replies only: a sentence that tells people not to use 112, or that 112
//     does not work, is removed; "112 or 112" collapses to one 112.
//
// Known conflicts, resolved towards never showing an invented number:
//  - "Call 911 people will help" is replaced but "Call 122 residents" is kept:
//    "people" counts only when no verb follows; residents, suspects, patients
//    and similar nouns are always counts.
//  - "Call #199" is replaced but "Order #199 shipped" is kept (order/case/section).

/** Real emergency or police codes. 112 is deliberately absent: it is the answer. */
export const SHORT_CODES: ReadonlySet<string> = new Set([
  "199", "767", "122", "911", "999", "123", "117", "119", "110", "000",
]);

export interface Typed { keys: Set<string>; shorts: Set<string>; text: string }
export type ScrubMode = "replace" | "remove";

// ── normalisation with a map back to the original ────────────────────────────

interface Norm { text: string; from: number[]; to: number[] }

const ZERO_WIDTH = /[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD\u180E\u202A-\u202E]/;
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D\u2043]/;
const BLANKS = /[^\S\r\n]/;

function normalise(src: string): Norm {
  const out: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const ch of src) {
    let n: string;
    if (ZERO_WIDTH.test(ch)) n = "";
    else if (DASHES.test(ch)) n = "-";
    else if (ch === "\u2028" || ch === "\u2029") n = "\n";
    else if (BLANKS.test(ch)) n = " ";
    else n = ch.normalize("NFKC");
    for (let k = 0; k < n.length; k++) {
      out.push(n[k]);
      from.push(i);
      to.push(i + ch.length);
    }
    i += ch.length;
  }
  return { text: out.join(""), from, to };
}

// ── words used by the rules ──────────────────────────────────────────────────

const VERBS = "call(?:s|ed|ing)?|dial(?:s|ed|led|ing|ling)?|ring(?:s|ing)?|rang|phon(?:e|es|ed|ing)|" +
  "reach(?:es|ed|ing)?|contact(?:s|ed|ing)?|text(?:s|ed|ing)?|sms|tr(?:y|ies|ied|ying)|us(?:e|es|ed|ing)";
const AFTER_VERB = "[\\s\"'\u201C\u201D\u2018\u2019(\\[{*_#:,\\-\u2013`]*";
const VERB_BEFORE = new RegExp(`\\b(?:${VERBS})(?:\\s+(?:on|at|to))?${AFTER_VERB}$`, "i");
const CUE = new RegExp(
  `\\b(?:${VERBS}|get(?:ting)?\\s+help|police|ambulance|fire|frsc|nema|lasema|lastma|nscdc|safety\\s+corps|` +
    "civil\\s+defen[cs]e|rescue|hospital|emergency|line|number|hotline|helpline|works)\\b|(?<!\\d)112(?!\\d)",
  "i",
);
const PLACE_BEFORE = /\b(?:room|rm|gate|flat|house|block|apartment|apt|suite|unit|plot|shop|bus|route|bed|seat|table|floor|ward|case|section|article|chapter|page|ticket|ref|reference|order|invoice|id|item)\s*(?:number|no\.?|#)?\s*[:#.\-]?\s*$/i;
const PLACE_AFTER = new Set([
  "bus", "route", "room", "gate", "flat", "house", "block", "plot", "street", "avenue", "road",
  "close", "crescent", "lane", "estate",
]);
const STREET_AFTER = /^,?\s+(?:[A-Z][a-z]+\s+){0,2}(?:Avenue|Ave|Street|St|Road|Rd|Close|Crescent|Drive|Way|Lane|Estate|Market|Junction)\b/;
const MONEY_AFTER = new Set([
  "naira", "kobo", "dollar", "dollars", "usd", "ngn", "pound", "pounds", "euro", "euros", "cedis",
]);
const COUNT_AFTER = new Set([
  "residents", "contacts", "friends", "volunteers", "members", "neighbours", "neighbors", "users",
  "students", "colleagues", "relatives", "families", "customers", "suspects", "victims", "patients",
  "cases", "incidents", "arrests", "vehicles", "cars", "houses", "kids", "children", "men", "women",
  "boys", "girls", "passengers", "workers", "responders", "officers", "soldiers", "survivors",
]);
const TIME_UNITS = new Set([
  "second", "seconds", "sec", "secs", "minute", "minutes", "min", "mins", "hour", "hours", "hr", "hrs",
  "day", "days", "week", "weeks", "month", "months", "year", "years",
]);
const UNITS = new Set([
  "km", "kms", "kilometre", "kilometres", "kilometer", "kilometers", "metre", "metres", "meter",
  "meters", "m", "mile", "miles", "kg", "gb", "mb", "ml", "litre", "litres", "liter", "liters", "percent",
  "times", "item", "items", "point", "points", "steps", "am", "pm", "degrees", "chars", "characters",
  "words", "messages", "texts", "units", "per", "grams", "mg",
]);
const PREP_BEFORE = /\b(?:in|for|after|within|every|about|around|than|over|during|last|past|next|per|a)\s*$/i;
const PEOPLE_WITH_VERB = /^\s*(?:people|persons)\s+(?:will|can|would|could|should|may|might|are|is|who|here|nearby)\b/i;
const COUNTED_WORDS = new Set([...TIME_UNITS, ...UNITS, ...COUNT_AFTER, ...MONEY_AFTER, "people", "persons", "person"]);

// ── step 2: digit runs, split into parts ─────────────────────────────────────

interface Part { s: number; e: number; key: string | null }
interface Tok { s: number; e: number; len: number }

const RUN = /\(?\+?\(?\d(?:[ \-./()]{0,3}\d)*/g;
const LETTERED = /(?<![A-Za-z0-9])0[78]00[ -]?(?=[0-9-]*[A-Za-z])(?:-?[A-Za-z0-9]){6,12}(?![A-Za-z0-9])/g;
const CURRENCY_BEFORE = /(?:[₦$£€]|\bN|\bNGN|\bUSD)\s?$/;

function isDate(a: string, b: string, c: string): boolean {
  const na = +a, nb = +b, nc = +c;
  if (a.length === 4 && na >= 1900 && na <= 2100 && b.length <= 2 && nb >= 1 && nb <= 12 &&
    c.length <= 2 && nc >= 1 && nc <= 31) return true;
  return a.length <= 2 && b.length <= 2 && c.length === 4 && na >= 1 && na <= 31 && nb >= 1 && nb <= 31;
}

/** Longest or shortest token end whose running digit count is in `allowed`. */
function pick(cum: number[], i: number, allowed: (c: number) => boolean, longest: boolean): number {
  let best = -1;
  for (let k = 0; k < cum.length; k++) {
    if (allowed(cum[k])) {
      best = i + k + 1;
      if (!longest) break;
    }
  }
  return best;
}

/** A complete phone number starting at token i: [end token (exclusive), key | null], or null. */
function phoneAt(t: string, toks: Tok[], i: number, hasVerb: boolean): [number, string | null] | null {
  const first = toks[i];
  if (CURRENCY_BEFORE.test(t.slice(Math.max(0, first.s - 4), first.s))) return null;
  let b = first.s - 1;
  if (t[b] === "(") b--;
  const plus = t[b] === "+";
  const cum: number[] = [];
  let c = 0;
  let digits = "";
  for (let k = i; k < toks.length && c <= 17; k++) {
    c += toks[k].len;
    cum.push(c);
    if (digits.length < 20) digits += t.slice(toks[k].s, toks[k].e).slice(0, 20 - digits.length);
  }
  const ng = (removed: number): [number, string | null] | null => {
    const j = pick(cum, i, (n) => n - removed >= 8 && n - removed <= 10, true);
    if (j < 0) return null;
    return [j, "0" + digits.slice(removed, removed + (cum[j - i - 1] - removed))];
  };
  if (plus || digits.startsWith("00")) {
    const lead = plus ? 0 : 2;
    const d = digits.slice(lead);
    if (d.startsWith("234")) {
      const r = ng(lead + 3 + (d[3] === "0" ? 1 : 0));
      if (r) return r;
    } else {
      const j = pick(cum, i, (n) => n - lead >= 8 && n - lead <= 15, true);
      if (j >= 0) return [j, "+" + digits.slice(lead, cum[j - i - 1])];
    }
  } else if (digits.startsWith("234")) {
    const r = ng(3 + (digits[3] === "0" ? 1 : 0));
    if (r) return r;
  } else if (digits[0] === "0") {
    const lens = /^0[78]00/.test(digits) ? [11, 12] : /^0[789][01]/.test(digits) ? [11] : [9, 10, 11];
    const j = pick(cum, i, (n) => lens.includes(n), lens.length === 2);
    if (j >= 0) return [j, digits.slice(0, cum[j - i - 1])];
  } else if (/^[789]/.test(digits) && (toks[i].len === 3 || toks[i].len === 10)) {
    const j = pick(cum, i, (n) => n === 10, false);
    if (j >= 0) return [j, "0" + digits.slice(0, 10)];
  }
  // A single long token that starts like a phone number is ambiguous: replace, never match.
  if (first.len >= 12 && first.len <= 16 && /^(?:0|234)/.test(digits)) return [i + 1, null];
  // Seven digits right after a contact verb are a local number.
  if (hasVerb && /^[2-9]/.test(digits)) {
    const j = pick(cum, i, (n) => n === 7, false);
    if (j >= 0) return [j, null];
  }
  return null;
}

function findPhones(t: string): Part[] {
  const found: Part[] = [];
  let masked = t;
  for (const m of t.matchAll(LETTERED)) {
    const s = m.index!;
    found.push({ s, e: s + m[0].length, key: m[0].toUpperCase().replace(/[^A-Z0-9]/g, "") });
    masked = masked.slice(0, s) + " ".repeat(m[0].length) + masked.slice(s + m[0].length);
  }
  for (const m of masked.matchAll(RUN)) {
    const rs = m.index!;
    const toks: Tok[] = [];
    for (const d of m[0].matchAll(/\d+/g)) {
      const s = rs + d.index!;
      toks.push({ s, e: s + d[0].length, len: d[0].length });
    }
    const tok = (k: number) => masked.slice(toks[k].s, toks[k].e);
    const sep = (k: number) => masked.slice(toks[k].e, toks[k + 1].s);
    // kind per token: P phone, S safe (date, marker, ratio, known code, counted), O other
    const kind: string[] = new Array(toks.length).fill("O");
    const groups: { i: number; j: number; key: string | null }[] = [];
    let i = 0;
    while (i < toks.length) {
      if (i + 2 < toks.length && /^[-/.]$/.test(sep(i)) && /^[-/.]$/.test(sep(i + 1)) &&
        isDate(tok(i), tok(i + 1), tok(i + 2))) {
        kind[i] = kind[i + 1] = kind[i + 2] = "S";
        i += 3;
        continue;
      }
      const decimal = i > 0 && sep(i - 1) === "." && kind[i - 1] !== "S";
      const ph = decimal ? null : phoneAt(masked, toks, i, VERB_BEFORE.test(masked.slice(Math.max(0, toks[i].s - 40), toks[i].s)));
      if (ph) {
        for (let k = i; k < ph[0]; k++) kind[k] = "P";
        groups.push({ i, j: ph[0], key: ph[1] });
        i = ph[0];
        continue;
      }
      const len = toks[i].len;
      const post = masked.slice(toks[i].e, toks[i].e + 30);
      if (len <= 2 && i + 1 < toks.length && sep(i) === "/" && toks[i + 1].len <= 2) {
        kind[i] = kind[i + 1] = "S"; // 24/7
        i += 2;
        continue;
      }
      if (len <= 2 && (/^[.)](?:\s|$)/.test(post) || (i + 1 < toks.length && /^[.)]$/.test(sep(i)) &&
        (sep(i) === ")" || (toks[i + 1].len === 11 && masked[toks[i + 1].s] === "0"))))) {
        kind[i] = "S"; // list marker
      } else if (len === 3 && (SHORT_CODES.has(tok(i)) || tok(i) === "112")) {
        kind[i] = "S";
      } else if (len <= 4) {
        const w = /^\s*([A-Za-z]+)/.exec(post)?.[1].toLowerCase();
        if (w && COUNTED_WORDS.has(w)) kind[i] = "S";
      }
      i++;
    }
    // Other tokens stuck to a phone are absorbed; the phone is then ambiguous.
    for (const g of groups) {
      let a = g.i, z = g.j;
      while (a > 0 && kind[a - 1] === "O") kind[--a] = "A";
      while (z < toks.length && kind[z] === "O") kind[z++] = "A";
      const key = a === g.i && z === g.j ? g.key : null;
      let s = toks[a].s;
      const e = toks[z - 1].e;
      if (masked[s - 1] === "+") s--;
      if (masked[s - 1] === "(" && masked.slice(s, e).includes(")")) s--;
      found.push({ s, e, key });
    }
  }
  return found.sort((x, y) => x.s - y.s);
}

function maskOut(t: string, spans: { s: number; e: number }[]): string {
  if (spans.length === 0) return t;
  const parts: string[] = [];
  let last = 0;
  for (const { s, e } of spans) {
    if (s < last) continue;
    parts.push(t.slice(last, s), "\u00A7".repeat(e - s));
    last = e;
  }
  parts.push(t.slice(last));
  return parts.join("");
}

// ── step 3: short codes ──────────────────────────────────────────────────────

interface Short { s: number; e: number; code: string; known: boolean; direct: boolean }

const WORD_DIGITS: Record<string, string> = {
  nine: "9", one: "1", two: "2", seven: "7", six: "6", three: "3", zero: "0",
};
function splitVariants(): string {
  const alts: string[] = [];
  for (const code of SHORT_CODES) {
    const d = code.split("");
    alts.push(d.join(""), d.join("-"), d.join(" "));
  }
  return alts.join("|");
}
const WORD_CODES = ["911", "999", "199", "767", "122"].map((c) =>
  c.split("").map((d) => Object.keys(WORD_DIGITS).find((w) => WORD_DIGITS[w] === d)!).join("[ -]+")
);
const CODE_TOKEN = new RegExp(
  `(?<!\\d)(?:${splitVariants()})(?!\\d)|\\b(?:${WORD_CODES.join("|")})\\b`,
  "gi",
);
const USSD = /\*\d+(?:\*\d+)+#?|\*\d+#/g;
const DIRECT_3 = new RegExp(`\\b(?:call|dial|ring|phone)\\b(?:\\s+(?:on|at))?${AFTER_VERB}(\\d{3})(?!\\d)`, "gi");
const DIRECT_TEXT = new RegExp(`\\b(?:text|sms)\\b(?:\\s+(?:to|on|at))?${AFTER_VERB}(\\d{3,5})(?!\\d)`, "gi");
const DIRECT_ON = new RegExp(
  `\\b(?:call|dial|ring|phone|reach|contact|text|sms)\\b(?:\\s+[A-Za-z'.&-]+){1,4}?\\s+(?:on|via|using)\\s*${AFTER_VERB}(\\d{3,5})(?!\\d)`,
  "gi",
);

function codeOf(token: string): string {
  const w = token.toLowerCase();
  if (/[a-z]/.test(w)) return w.split(/[ -]+/).map((x) => WORD_DIGITS[x]).join("");
  return token.replace(/\D/g, "");
}

function candidates(t: string): Short[] {
  const out = new Map<number, Short>();
  for (const m of t.matchAll(CODE_TOKEN)) {
    const code = codeOf(m[0]);
    if (SHORT_CODES.has(code)) out.set(m.index!, { s: m.index!, e: m.index! + m[0].length, code, known: true, direct: false });
  }
  for (const re of [DIRECT_3, DIRECT_TEXT, DIRECT_ON]) {
    for (const m of t.matchAll(re)) {
      const code = m[1];
      if (code === "112") continue;
      const s = m.index! + m[0].length - code.length;
      out.set(s, { s, e: s + code.length, code, known: SHORT_CODES.has(code), direct: true });
    }
  }
  return [...out.values()].sort((a, b) => a.s - b.s);
}

const NEG_BEFORE = new RegExp(
  `\\b(?:do not|don't|dont|never|not|avoid|cannot|can't)\\s+(?:\\w+\\s+)?(?:${VERBS}|rely\\s+on|trust)\\s+(?:the\\s+)?[\\s"'(*#]*$|` +
    "\\b(?:instead of|rather than|other than|not|except)\\s*[\\s\"'(*#]*$",
  "i",
);
const NEG_AFTER = /^(?:[\s,/&]+(?:(?:and|or)[\s,/&]+)?\d{3,5}(?!\d))*\s*(?:\w+\s+)?(?:does not|doesn't|do not|don't|won't|will not|is not|isn't|are not|aren't|may not|might not|cannot|can't|never)\b/i;

function isPhoneUse(t: string, c: Short, cue: boolean, typed: Typed): boolean {
  if (typed.shorts.has(c.code)) return false;
  const pre = t.slice(Math.max(0, c.s - 60), c.s);
  const post = t.slice(c.e, c.e + 60);
  if (/[₦$£€]\s?$/.test(pre) || /\bN\s?$/.test(pre) || /\bNGN\s?$/i.test(pre)) return false;
  if (/\d[.,]$/.test(pre) || /^[.,]\d/.test(post) || /^%/.test(post)) return false;
  const before = /(\d+)[-/:]$/.exec(pre);
  if (before && !SHORT_CODES.has(before[1]) && before[1] !== "112") return false;
  const after = /^[-/:](\d+)/.exec(post);
  if (after && !SHORT_CODES.has(after[1]) && after[1] !== "112") return false;
  if (PLACE_BEFORE.test(pre) || STREET_AFTER.test(post)) return false;
  if (NEG_BEFORE.test(pre.replace(/^[\s\S]*[.!?;\n]/, "")) || NEG_AFTER.test(post)) return false;
  const w = /^\s*([A-Za-z]+)/.exec(post)?.[1].toLowerCase() ?? "";
  if (PLACE_AFTER.has(w) || MONEY_AFTER.has(w) || COUNT_AFTER.has(w)) return false;
  if ((w === "people" || w === "persons") && !PEOPLE_WITH_VERB.test(post)) return false;
  const duration = TIME_UNITS.has(w) && PREP_BEFORE.test(pre);
  if (duration) return false;
  if (c.direct) return c.known || !UNITS.has(w);
  if (!c.known || !cue) return false;
  return !UNITS.has(w);
}

// ── public API ───────────────────────────────────────────────────────────────

/** The numbers and short codes a user wrote. Callers join the user's messages with "\n". */
export function typedNumbers(userText: string): Typed {
  const n = normalise(userText);
  const phones = findPhones(n.text);
  const masked = maskOut(n.text, phones);
  const shorts = new Set(candidates(masked).map((c) => c.code));
  for (const m of masked.matchAll(/(?<![\d,.])\d{3,5}(?!\d|[.,]\d)/g)) shorts.add(m[0]);
  const keys = new Set<string>();
  for (const p of phones) if (p.key !== null) keys.add(p.key);
  return { keys, shorts, text: n.text.toLowerCase() };
}

/** Key of the single, unambiguous number in `text`, or null. */
export function singleNumberKey(text: string): string | null {
  const phones = findPhones(normalise(text).text);
  return phones.length === 1 ? phones[0].key : null;
}

/** A reference counts as typed when it appears as a whole token, ignoring case and spacing. */
export function typedReference(ref: string, typed: Typed): boolean {
  const chars = [...normalise(ref).text.toLowerCase().replace(/\s+/g, "")];
  if (chars.length === 0) return false;
  const body = chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*");
  return new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`).test(typed.text);
}

/**
 * Replaces ("replace": with 112) or deletes ("remove") every phone number and every
 * short code the user did not type. Anything else stays byte for byte.
 */
export function scrubNumbers(text: string, typed: Typed, mode: ScrubMode): string {
  const n = normalise(text);
  const t = n.text;
  const phones = findPhones(t);
  const spans: { s: number; e: number }[] = [];
  for (const p of phones) if (p.key === null || !typed.keys.has(p.key)) spans.push(p);

  let masked = maskOut(t, phones);
  const cue = CUE.test(t);
  const ussd: { s: number; e: number }[] = [];
  for (const m of masked.matchAll(USSD)) {
    const s = m.index!, e = s + m[0].length;
    const codes = m[0].split(/\D+/).filter((c) => SHORT_CODES.has(c));
    if (codes.length > 0 && !codes.some((c) => typed.shorts.has(c)) && cue) ussd.push({ s, e });
  }
  spans.push(...ussd);
  masked = maskOut(masked, ussd);
  for (const c of candidates(masked)) if (isPhoneUse(masked, c, cue, typed)) spans.push(c);

  let out = text;
  if (spans.length > 0) {
    spans.sort((a, b) => a.s - b.s);
    const parts: string[] = [];
    let last = 0;
    for (const { s, e } of spans) {
      const os = n.from[s], oe = n.to[e - 1];
      if (os < last) continue;
      parts.push(text.slice(last, os), mode === "replace" ? "112" : "");
      last = oe;
    }
    parts.push(text.slice(last));
    out = parts.join("");
  }
  return mode === "replace" ? collapse112(dropAgainst112(out)) : spans.length > 0 ? tidy(out) : out;
}

const AGAINST_112 = [
  new RegExp(
    `\\b(?:do not|don't|dont|never|not|avoid|cannot|can't)\\s+(?:\\w+\\s+)?(?:${VERBS}|rely\\s+on|trust)\\s+(?:\\w+\\s+){0,3}?112\\b`,
    "i",
  ),
  /(?<!\d)112\b[^.!?;\n,]{0,25}?\b(?:does not|doesn't|do not|won't|will not|is not|isn't|are not|aren't|may not|might not|cannot|can't|fails?|failed|is down|unavailable|not working|not available)\b/i,
];

/** Never tell anyone not to use 112, or that it does not work: such sentences are removed. */
function dropAgainst112(s: string): string {
  if (!s.includes("112")) return s;
  let changed = false;
  const parts = s.match(/[^.!?;\n]+[.!?;]*|\n+|[.!?;]+/g) ?? [];
  const kept = parts.filter((p) => {
    const bad = p.includes("112") && AGAINST_112.some((r) => r.test(p));
    if (bad) changed = true;
    return !bad;
  });
  if (!changed) return s;
  return kept.join("").replace(/[ \t]{2,}/g, " ").trim();
}

/** "112 or 112" (after replacing two codes) reads as one 112. */
function collapse112(s: string): string {
  return s.replace(/\b112(?:(?:\s*[,/&]\s*(?:(?:or|and)\s+)?|[ \t]+(?:(?:or|and)[ \t]+)?)112\b)+/gi, "112");
}

/** Spacing left behind after numbers were deleted from a short field. */
function tidy(s: string): string {
  let r = s.replace(/\(\s*\)|\[\s*\]/g, "").replace(/[ \t]{2,}/g, " ").replace(/\s+([,;:])/g, "$1");
  let prev: string;
  do {
    prev = r;
    r = r.replace(/[\s,;:/\-\u2013(]+$/, "").replace(/^[\s,;:/\-\u2013)]+/, "")
      .replace(/\s+(?:or|and|on|at|to)$/i, "");
  } while (r !== prev);
  return r;
}
