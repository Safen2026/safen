// One shared finder for phone numbers, used on Claude's replies AND on the
// user's own words, so both sides agree on what a number is.
//
// Matching runs on a normalised copy of the text (NFKC, zero-width characters
// removed, dash and space variants unified). Every match is mapped back to the
// original string, so the visible text only changes where a number is replaced.
//
// Long numbers: find a run of digits with tolerant separators (space, - . / and
// brackets; never a comma or a line break), then decide by the digits: Nigerian
// mobile or landline (0..., +234/00234/234 with or without (0), or the 10-digit
// form without the zero), 0700/0800 (letters allowed: 0800CALLNOW), or another
// international number (+ or 00). Dates, date-times, money, times, coordinates and
// thousands-separated amounts are not numbers.
//
// Short codes: only SHORT_CODES, and only with a cue in the same sentence (a
// contact word or an emergency noun). Every code in that sentence is replaced,
// unless it reads as an amount, count, unit, room, street or bus number.
//
// Known conflict: "Call 911 people will help" (replace) vs "Call 122 residents"
// (keep). "people" is kept as a count unless a verb follows it; "residents" and
// similar nouns are always counts. Right after a contact verb a known code is a
// phone number whatever follows, except money, street/room/bus numbers and
// counts of people.

/** Real emergency or police codes. 112 is deliberately absent: it is the answer. */
export const SHORT_CODES: ReadonlySet<string> = new Set([
  "199", "767", "122", "911", "999", "123", "117", "119", "110", "000",
]);

export interface Typed { keys: Set<string>; shorts: Set<string>; compact: string }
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

// ── long numbers ─────────────────────────────────────────────────────────────

interface Long { s: number; e: number; key: string }

const RUN = /\(?\+?\(?\d(?:[ \-./()]{0,3}\d)*/g;
const LETTERED = /(?<![A-Za-z0-9])0[78]00[ -]?(?=[0-9-]*[A-Za-z])(?:-?[A-Za-z0-9]){6,12}(?![A-Za-z0-9])/g;
const MAX_RETRIES = 6;
const CHUNK = 40; // no real number is longer; keeps long hostile runs linear

function isDateLike(tokens: string[]): boolean {
  if (tokens.length < 3) return false;
  const [a, b, c] = tokens;
  const na = +a, nb = +b, nc = +c;
  if (a.length === 4 && na >= 1900 && na <= 2100 && b.length <= 2 && nb >= 1 && nb <= 12 &&
    c.length <= 2 && nc >= 1 && nc <= 31) return true;
  return a.length <= 2 && b.length <= 2 && c.length === 4 && na >= 1 && na <= 31 && nb >= 1 && nb <= 31;
}

function nigerian(rest: string): string | null {
  const sig = rest.startsWith("0") ? rest.slice(1) : rest;
  return sig.length >= 8 ? "0" + sig : null;
}

/** Canonical local key of a digit run, or null when the run is not a phone number. */
function classify(run: string): string | null {
  const plus = /^\(?\+/.test(run);
  const tokens = run.split(/\D+/).filter(Boolean);
  let d = tokens.join("");
  if (d.length < 8) return null;
  if (!plus && /^\(?\d\./.test(run)) return null; // a decimal such as 9.0765
  if (isDateLike(tokens)) return null;
  if (plus || d.startsWith("00")) {
    if (!plus) d = d.slice(2);
    if (d.length < 8) return null;
    return d.startsWith("234") ? nigerian(d.slice(3)) ?? "+" + d : "+" + d;
  }
  if (d.startsWith("234") && d.length >= 11) return nigerian(d.slice(3));
  if (d.startsWith("0")) return d.length >= 9 ? d : null;
  if (/^[789]/.test(d) && d.length === 10 && (tokens.length === 1 || tokens[0].length === 3)) return "0" + d;
  return null;
}

const CURRENCY_BEFORE = /(?:[₦$£€]|\bN|\bNGN|\bUSD)\s?$/;

function findLongs(t: string, retry = true): Long[] {
  const found: Long[] = [];
  let masked = t;
  for (const m of t.matchAll(LETTERED)) {
    const s = m.index!;
    found.push({ s, e: s + m[0].length, key: m[0].toUpperCase().replace(/[^A-Z0-9]/g, "") });
    masked = masked.slice(0, s) + " ".repeat(m[0].length) + masked.slice(s + m[0].length);
  }
  for (const m of masked.matchAll(RUN)) {
    let s = m.index!;
    const end = s + m[0].length;
    if (m[0].startsWith("(") && !m[0].includes(")")) s++; // keep an outer bracket out of the match
    while (s < end) {
      // A very long run is read in chunks that break at a space where possible.
      let e = end;
      if (end - s > CHUNK) {
        e = s + CHUNK;
        for (let k = e - 1; k > s; k--) {
          if (masked[k] === " ") { e = k + 1; break; }
        }
      }
      // Try the whole chunk, then (when retrying) suffixes that follow a space,
      // such as a number right after "5. ".
      let at = s;
      let tried = 0;
      let hit = false;
      while (at < e && tried <= (retry ? MAX_RETRIES : 0)) {
        const key = classify(masked.slice(at, e));
        if (key !== null && !CURRENCY_BEFORE.test(masked.slice(Math.max(0, at - 4), at))) {
          found.push({ s: at, e, key });
          hit = true;
          break;
        }
        tried++;
        let next = at + 1;
        while (next < e && !(masked[next - 1] === " " && /\d|[(+]/.test(masked[next]))) next++;
        at = next;
      }
      s = hit || e > s ? e : e + 1;
    }
  }
  return found.sort((a, b) => a.s - b.s);
}

function maskOut(t: string, spans: { s: number; e: number }[]): string {
  if (spans.length === 0) return t;
  const parts: string[] = [];
  let last = 0;
  for (const { s, e } of spans) {
    parts.push(t.slice(last, s), "\u00A7".repeat(e - s));
    last = e;
  }
  parts.push(t.slice(last));
  return parts.join("");
}

// ── short codes ──────────────────────────────────────────────────────────────

interface Short { s: number; e: number; code: string }

const WORD_CODES: Record<string, string> = {
  "nine one one": "911", "nine nine nine": "999", "one nine nine": "199",
  "seven six seven": "767", "one two two": "122",
};
const CODE_TOKEN = new RegExp(
  "(?<!\\d)(?:9[ -]?1[ -]?1|9[ -]?9[ -]?9|\\d{3})(?!\\d)|" +
    "\\b(?:nine[ -]+one[ -]+one|nine[ -]+nine[ -]+nine|one[ -]+nine[ -]+nine|seven[ -]+six[ -]+seven|one[ -]+two[ -]+two)\\b",
  "gi",
);
const USSD = /\*\d+(?:\*\d+)+#?|\*\d+#/g;

function codeOf(token: string): string {
  const w = token.toLowerCase().replace(/[ -]+/g, " ");
  return WORD_CODES[w] ?? token.replace(/\D/g, "");
}

function codeTokens(t: string): Short[] {
  const out: Short[] = [];
  for (const m of t.matchAll(CODE_TOKEN)) {
    const code = codeOf(m[0]);
    if (SHORT_CODES.has(code)) out.push({ s: m.index!, e: m.index! + m[0].length, code });
  }
  return out;
}

const CUE = new RegExp(
  "\\b(?:call(?:s|ed|ing)?|dial(?:s|ed|led|ing|ling)?|ring(?:s|ing)?|rang|phon(?:e|es|ed|ing)|" +
    "reach(?:es|ed|ing)?|contact(?:s|ed|ing)?|text(?:s|ed|ing)?|sms|tr(?:y|ies|ied|ying)|us(?:e|es|ed|ing)|" +
    "get(?:ting)?\\s+help|police|ambulance|fire\\s+service|frsc|emergency|line|number|hotline|helpline)\\b",
  "i",
);
const VERB_BEFORE = new RegExp(
  "\\b(?:call(?:s|ed|ing)?|dial(?:s|ed|led|ing|ling)?|ring(?:s|ing)?|rang|phon(?:e|es|ed|ing)|" +
    "reach(?:es|ed|ing)?|contact(?:s|ed|ing)?|text(?:s|ed|ing)?|sms|tr(?:y|ies|ied|ying)|us(?:e|es|ed|ing))" +
    "[\\s\"'\u201C\u201D\u2018\u2019(\\[{*_#:,\\-\u2013`]*$",
  "i",
);
const PLACE_BEFORE = /\b(?:room|rm|gate|flat|house|block|apartment|apt|suite|unit|plot|shop|bus|route|bed|seat|table|floor|ward)\s*[:#.\-]?\s*$/i;
const PLACE_AFTER = new Set([
  "bus", "route", "room", "gate", "flat", "house", "block", "plot", "street", "avenue", "road",
  "close", "crescent", "lane", "estate",
]);
const STREET_AFTER = /^\s+(?:[A-Z][a-z]+\s+){0,2}(?:Avenue|Ave|Street|St|Road|Rd|Close|Crescent|Drive|Way|Lane|Estate|Market|Junction)\b/;
const MONEY_AFTER = new Set([
  "naira", "kobo", "dollar", "dollars", "usd", "ngn", "pound", "pounds", "euro", "euros", "cedis",
]);
const COUNT_AFTER = new Set([
  "residents", "contacts", "friends", "volunteers", "members", "neighbours", "neighbors", "users",
  "students", "colleagues", "relatives", "families", "customers",
]);
const UNIT_AFTER = new Set([
  "second", "seconds", "sec", "secs", "minute", "minutes", "min", "mins", "hour", "hours", "hr", "hrs",
  "day", "days", "week", "weeks", "month", "months", "year", "years", "km", "kms", "kilometre",
  "kilometres", "kilometer", "kilometers", "metre", "metres", "meter", "meters", "m", "mile", "miles",
  "kg", "gb", "mb", "percent", "times", "item", "items", "point", "points", "steps", "am", "pm",
  "degrees", "chars", "characters", "words", "messages", "texts", "reports", "calls", "units",
  "people", "persons", "person",
]);
const PEOPLE_WITH_VERB = /^\s*(?:people|persons)\s+(?:will|can|would|could|should|may|might|are|is|who|here|nearby)\b/i;

/** Decides whether the known code at [s,e) is a phone number to replace. */
function isPhoneUse(t: string, s: number, e: number, cue: boolean): boolean {
  const pre = t.slice(Math.max(0, s - 40), s);
  const post = t.slice(e, e + 60);
  if (/[₦$£€]\s?$/.test(pre) || /\bN\s?$/.test(pre) || /\bNGN\s?$/i.test(pre)) return false;
  if (/\d[.,]$/.test(pre) || /^[.,]\d/.test(post) || /^%/.test(post)) return false;
  const before = /(\d+)[-/:]$/.exec(pre);
  if (before && !SHORT_CODES.has(before[1]) && before[1] !== "112") return false;
  const after = /^[-/:](\d+)/.exec(post);
  if (after && !SHORT_CODES.has(after[1]) && after[1] !== "112") return false;
  if (PLACE_BEFORE.test(pre) || STREET_AFTER.test(post)) return false;
  const w = /^\s*([A-Za-z]+)/.exec(post)?.[1].toLowerCase() ?? "";
  if (PLACE_AFTER.has(w) || MONEY_AFTER.has(w) || COUNT_AFTER.has(w)) return false;
  const people = w === "people" || w === "persons";
  if (people && !PEOPLE_WITH_VERB.test(post)) return false;
  if (VERB_BEFORE.test(pre)) return true;
  if (!cue) return false;
  return !UNIT_AFTER.has(w);
}

function sentenceCues(t: string): (pos: number) => boolean {
  const bounds: number[] = [0];
  for (const m of t.matchAll(/[.!?;]+(?=\s|$)|\n\s*\n/g)) bounds.push(m.index! + m[0].length);
  bounds.push(t.length + 1);
  const cache = new Map<number, boolean>();
  return (pos: number) => {
    let lo = 0, hi = bounds.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (bounds[mid] <= pos) lo = mid; else hi = mid;
    }
    let v = cache.get(lo);
    if (v === undefined) {
      v = CUE.test(t.slice(bounds[lo], Math.min(t.length, bounds[hi])));
      cache.set(lo, v);
    }
    return v;
  };
}

// ── public API ───────────────────────────────────────────────────────────────

export function compactText(s: string): string {
  return normalise(s).text.toLowerCase().replace(/\s+/g, "");
}

/** The numbers and short codes a user wrote. Callers join the user's messages with "\n". */
export function typedNumbers(userText: string): Typed {
  const n = normalise(userText);
  const longs = findLongs(n.text, false);
  const shorts = new Set(codeTokens(maskOut(n.text, longs)).map((c) => c.code));
  return { keys: new Set(longs.map((l) => l.key)), shorts, compact: compactText(userText) };
}

/** Canonical key of the single number in `text`, or null if none or more than one. */
export function singleNumberKey(text: string): string | null {
  const keys = new Set(findLongs(normalise(text).text, false).map((l) => l.key));
  return keys.size === 1 ? [...keys][0] : null;
}

/**
 * Replaces ("replace": with 112) or deletes ("remove") every long number and every
 * cued short code that the user did not type. Anything else stays byte for byte.
 */
export function scrubNumbers(text: string, typed: Typed, mode: ScrubMode): string {
  const n = normalise(text);
  const t = n.text;
  const spans: { s: number; e: number }[] = [];
  const longs = findLongs(t);
  for (const l of longs) if (!typed.keys.has(l.key)) spans.push(l);

  let masked = maskOut(t, longs);
  const cueAt = sentenceCues(t);
  const ussd: { s: number; e: number }[] = [];
  for (const m of masked.matchAll(USSD)) {
    const s = m.index!, e = s + m[0].length;
    const codes = m[0].split(/\D+/).filter((c) => SHORT_CODES.has(c));
    if (codes.length > 0 && !codes.some((c) => typed.shorts.has(c)) && cueAt(s)) ussd.push({ s, e });
  }
  spans.push(...ussd);
  masked = maskOut(masked, ussd);
  for (const c of codeTokens(masked)) {
    if (typed.shorts.has(c.code)) continue;
    if (isPhoneUse(masked, c.s, c.e, cueAt(c.s))) spans.push(c);
  }
  if (spans.length === 0) return text;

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
  const out = parts.join("");
  return mode === "replace" ? collapse112(out) : tidy(out);
}

/** "112 or 112" (after replacing two codes) reads as one 112. */
function collapse112(s: string): string {
  return s.replace(/\b112(?:(?:\s*[,/&]\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)112\b)+/gi, "112");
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
