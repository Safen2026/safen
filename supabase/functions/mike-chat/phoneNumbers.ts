// One shared finder for phone numbers, used on Claude's replies AND on the
// user's own words, so both sides agree on what a number is. It never judges
// what a sentence means: it marks a number, and every other character stays.
//
//  1. Normalise (NFKC, zero-width characters, dashes, spaces), with a map back
//     to the original string.
//  2. Long phone numbers: split each run of digits into dates, phones, list
//     markers, ratios, codes and counts. Digits stuck to a phone that are none
//     of these make it ambiguous: marked in a reply, never matched to the user.
//  3. Short codes, unless notACode (money, counts, units, places, IDs, rates):
//     - a known code with a contact or agency word in its own sentence, or
//       leading the sentence after one ("Call 112. Or 199.");
//     - any other 3 to 5 digits only when attached to such a word ("call 627").

/** Real emergency or police codes. 112 is deliberately absent: it is the answer. */
export const SHORT_CODES: ReadonlySet<string> = new Set([
  "199", "767", "122", "911", "999", "123", "117", "119", "110", "000",
]);

/** What an untrusted number becomes in a reply the user reads. */
export const NUMBER_REMOVED = "[number removed]";

export interface Typed { keys: Set<string>; shorts: Set<string>; text: string }
export type ScrubMode = "mark" | "remove";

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

// ── is a number attached to a contact word? ──────────────────────────────────

const CONTACT = "(?:call(?:s|ed|ing)?|dial(?:s|l?ed|l?ing)?|ring(?:s|ing)?|rang|phon(?:e|es|ed|ing)|" +
  "text(?:s|ed|ing)?|sms|contact(?:ed|ing)?)";
const AGENCY = "(?:police|ambulance|fire|frsc|nema|sema|lasema|lastma|lasambus|nscdc|naptip|ncdc|ndlea|rrs|" +
  "(?:road\\s+)?safety\\s+corps|road\\s+safety|civil\\s+defen[cs]e|rescue|hospital|station|emergency)";
const HELPLINE = "(?:(?:(?<!\\b(?:top|bottom|first|second|upper|lower)\\s)numbers?|lines?)(?!\\s+of\\b)|helplines?|hotlines?|short\\s?codes?|toll[- ]free)";
const PUNCT = "[\\s\"'\u201C\u201D\u2018\u2019(\\[{*_#:,\\-`]*$";
const words = (max: number) => `(?:\\s+[a-z'\u2019.&-]+,?){1,${max}}?`;

const CUE = new RegExp(`\\b(?:${CONTACT}|${AGENCY}|${HELPLINE})\\b`, "i");

/** Tested against the words before a number, in the same sentence. */
const ATTACHED = [
  `\\b${CONTACT}(?:\\s+(?:on|at|to))?${PUNCT}`, // call 627
  `\\b(?:${CONTACT}|reach(?:ed|ing)?)${words(6)}\\s+(?:on|via|using)${PUNCT}`, // reach X on 627
  `\\b(?:${CONTACT}${words(3)}|reach${words(6)})\\s+at${PUNCT}`, // call X at 6232
  `\\b(?:text|sms)${words(4)}\\s+to${PUNCT}`, // text HELP to 627
  `\\b${CONTACT}${words(6)}\\s*\\($`, // call NCDC (6232)
  `\\b${HELPLINE}(?:\\s+for${words(4)})?\\s+(?:is|are|was)${PUNCT}`, // the number is 627
  `\\b(?:helpline|hotline)${PUNCT}`, // NAPTIP helpline 627
  `\\b(?:${AGENCY}|${HELPLINE})(?:\\s+[a-z]+){0,2}\\s*[:(]${PUNCT}`, // Police: 627
  `\\b${AGENCY}(?:\\s+(?:is|are))?(?:\\s+(?:toll[- ])?free)?\\s+on${PUNCT}`, // NCDC is on 6232
].map((r) => new RegExp(r, "i"));
const DIRECT = new RegExp(ATTACHED[0].source, "i");
/** In a sentence after a contact word or 112: "Lagos also has 767", "for crashes, it's 122". */
const OFFERED = new RegExp(`\\b(?:use|has|it['\u2019]s|is)${PUNCT}`, "i");
const KNOWN_DIRECT = new RegExp(`\\b(?:reach|try(?:ing)?|help\\s+(?:on|at))${PUNCT}`, "i");
/** "199 or " in "call 199 or 767": what holds for the first number holds for the next. */
const LISTED = /(?:\uE000+|(?<![\d.,])\d{3,5}|\d[\d -]{5,14}\d)[)"'*_]*\s*(?:[,/&|]|\b(?:or|and)\b)\s*(?:(?:or|and)\s+)?$/i;

/** End of a sentence: . ! ? before a space or closing mark, a semicolon, or a line break. */
const SENTENCE_END = /[.!?]+(?=[\s"'\u201D\u2019)\]*_]|$)|[;\n]/g;
const ABBREVIATION = /\b(?:no|tel|e\.g|i\.e|dr|mrs?|st)$/i;

/** The words before position `s`, back to the start of its sentence (or 100 characters). */
function before(t: string, s: number): string {
  const pre = t.slice(Math.max(0, s - 100), s);
  let start = 0;
  for (const m of pre.matchAll(SENTENCE_END)) {
    const end = m.index! + m[0].length;
    if ((end < pre.length || /[;\n]/.test(m[0])) && !ABBREVIATION.test(pre.slice(0, m.index))) start = end;
  }
  return pre.slice(start);
}

/** The words before a number, without the numbers listed just before it. */
function stemOf(pre: string): string {
  for (;;) {
    const cut = Math.max(0, pre.length - 30);
    const m = LISTED.exec(pre.slice(cut));
    if (!m) return pre;
    pre = pre.slice(0, cut + m.index);
  }
}

function isAttached(stem: string): boolean {
  // The cheap test first: nothing can be attached without one of these words.
  return (CUE.test(stem) || /\breach/i.test(stem)) && ATTACHED.some((r) => r.test(stem));
}

// ── numbers that are never a code ────────────────────────────────────────────

const MONEY_BEFORE = /(?:[₦$£€]|\bN|\bNGN|\bUSD)\s?$/;
const ID_BEFORE = /\b(?:room|rm|gate|flat|house|block|apartment|apt|suite|unit|plot|shop|bus|route|bed|seat|table|floor|ward|(?<!\b(?:any|that|this)\s)case|section|article|chapter|page|post|ticket|ref|reference|order|invoice|account|acct|badge|check-?in|id|item|km|exit|plate|report\s+number)\s*(?:number|no\.?)?(?:\s+(?:is|was))?[\s:#.\-]*$/i;
const PLATE_BEFORE = /\bplate\b.{0,40}$|\b[A-Z]{3}[- ]$/i;
const PLATE_AFTER = /^[- ]?(?!OR|ON|IN|TO|IF|AT|IS)[A-Z]{2}\b/;
const STREET_AFTER = /^,?\s+(?:[A-Z][a-z]+\s+){1,3}(?:Avenue|Ave|Street|St|Road|Rd|Close|Crescent|Drive|Way|Lane|Estate|Market|Junction)\b(?!\s+Safety)/;
const COUNT_BEFORE = /\b(?:about|around|almost|nearly|roughly|over|under|above|below|past|up\s+to|aim(?:ing)?\s+for|than|least|most|between|another|arrested|rescued|killed|injured|treated|freed|saved|recovered|reach(?:es|ed)|had|have)\s+$/i;
/** "her pulse is 122", "pressure stays at 110", "the bottom number is 110", "a reading of 110". */
const MEASURE_BEFORE = /\b(?:rate|pulse|pressure|speed|temperature|sugar|glucose|depth|reading|(?:top|bottom|first|second|upper|lower)(?:\s+(?:number|figure)|(?=\s+is\b))|death\s+toll|crowd|group|total|fees?|fine|cost|price|bill)(?:\s+(?:is|was|of|at|to|stays|goes|rises|drops|reads|now))*\s+$/i;
/** Words that make "the number is 300" or "it's 110 now" a reading, not a line to call. */
const METER = /\b(?:pulse|pressure|sugar|glucose|meter|monitor|readings?|heart\s*rate|oxygen|temperature)\b/i;
const CLOCK = /^(?:[01]\d|2[0-3])[0-5]\d$/;
const COUNT_AFTER = /^\s+(?:of\s+(?:them|the|those)|were|have|(?:were\s+)?(?:arrested|dead|died|injured|wounded|killed|missing|rescued)|(?:calls\s+)?(?:an?|every|each)\s+(?:second|minute|hour|day)|per)\b/i;
/** "110 or more", "160 over 110", "110/min". */
const AMOUNT_AFTER = /^\s+or\s+(?:more|higher|above|over|less|lower|below|under)\b|^\s+over\s+\d|^\s?\/\s?(?:min|minute|sec|second|hr|hour|day)\b/i;
const UNIT = /^(?:km|kmh|kph|mph|kilomet(?:re|er)|met(?:re|er)|m|cm|mm|centimet(?:re|er)|millimet(?:re|er)|ft|feet|foot|inch|mile|kg|gb|mb|ml|mg|mmhg|mmol|bpm|v|kv|volt|celsius|lit(?:re|er)|percent|per|am|pm|naira|kobo|usd|ngn|bus|route|street|avenue|estate|level|people|persons?|men|women|children)$/i;
const TIME = /^(?:second|sec|minute|min|hour|hr|day|week|month|year)s?$/i;
/** Words that end in s without being a plural noun, or that describe a phone line. */
const NOT_PLURAL = /(?:ss|us|is|'s|\u2019s)$|^(?:has|was|does|goes|gets|lets|yes|sms|always|sometimes|perhaps|besides|afterwards|lagos|weekdays|weekends|nights|calls|lines|operators|works|helps|reaches|connects|covers|handles|answers|responds|serves|takes|gives|runs|rings|operates|remains|exists|links|means|comes|costs|needs|seems|looks|stays|stops|fails)$/i;
const FUNCTION_WORD = /^(?:and|or|for|to|in|on|at|if|is|it|its|the|an?|are|as|by|but|so|now|not|then|when|while|with|from|will|can|may|before|after|until|because|your|their|his|her|this|these|those|does|do|also)$/i;

/** Is the number followed by what it counts? `gap` allows words between: "119 armed men". */
function isCounted(post: string, gap: number): boolean {
  const m = /^\s*([A-Za-z'\u2019]+)(?:\s+([A-Za-z'\u2019]+))?(?:\s+([A-Za-z'\u2019]+))?/.exec(post);
  if (!m) return false;
  for (const w of m.slice(1, 2 + gap)) {
    if (!w || FUNCTION_WORD.test(w)) return false;
    if (UNIT.test(w) || TIME.test(w) || (/..s$/i.test(w) && !NOT_PLURAL.test(w))) return true;
    if (NOT_PLURAL.test(w)) return false;
  }
  return false;
}

function notACode(pre: string, stem: string, post: string, code: string): boolean {
  if (MONEY_BEFORE.test(pre) || /\d[.,]$/.test(pre) || /^(?:[.,]\d|\s?[%°])/.test(post)) return true;
  // Part of a longer figure, unless its neighbour is a code too ("112/199").
  const isCode = (n?: string) => n === undefined || n === "112" || SHORT_CODES.has(n);
  if (!isCode(/(\d+)[-/:]$/.exec(pre)?.[1]) || !isCode(/^[-/:](\d+)/.exec(post)?.[1])) return true;
  if (/^(?:-|\s+to\s+)\d{2,3}(?!\d)/.test(post) || /\d(?:-|\s+to\s+)$/.test(pre)) return true;
  if (/\bat\s+$/i.test(pre) && CLOCK.test(code)) return true;
  if (ID_BEFORE.test(pre) || STREET_AFTER.test(post)) return true;
  if (PLATE_BEFORE.test(pre) && PLATE_AFTER.test(post)) return true;
  if (COUNT_BEFORE.test(pre) || MEASURE_BEFORE.test(pre)) return true;
  if (COUNT_AFTER.test(post) || AMOUNT_AFTER.test(post)) return true;
  if (!DIRECT.test(stem)) {
    // "199 day and night" describes a phone line, not a length of time.
    return !/^\s+day\s+(?:and|or)\s+night/i.test(post) && isCounted(post, 2);
  }
  // Right after "call", a known code wins over a time or a new clause ("call 911 people will help").
  if (SHORT_CODES.has(code) && (/^\s*people\s+(?:will|can|are)\b/i.test(post) ||
    TIME.test(/^\s*([A-Za-z]+)/.exec(post)?.[1] ?? ""))) return false;
  return isCounted(post, 0);
}

// ── long phone numbers: digit runs, split into parts ─────────────────────────

interface Part { s: number; e: number; key: string | null }
interface Tok { s: number; e: number; len: number }

const RUN = /\(?\+?\(?\d(?:[ \-./()]{0,3}\d)*/g;
const LETTERED = /(?<![A-Za-z0-9])0[78]00[ -]?(?=[0-9-]*[A-Za-z])(?:-?[A-Za-z0-9]){6,12}(?![A-Za-z0-9])/g;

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
function phoneAt(t: string, toks: Tok[], i: number, attached: () => boolean): [number, string | null] | null {
  const first = toks[i];
  if (MONEY_BEFORE.test(t.slice(Math.max(0, first.s - 4), first.s))) return null;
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
  // Seven digits where a code would be are a local number.
  if (/^[2-9]/.test(digits) && (first.len === 3 || first.len === 7)) {
    const j = pick(cum, i, (n) => n === 7, false);
    if (j >= 0 && !isCounted(t.slice(toks[j - 1].e, toks[j - 1].e + 40), 0) && attached()) return [j, digits.slice(0, 7)];
  }
  return null;
}

function findPhones(t: string): Part[] {
  const found: Part[] = [];
  for (const m of t.matchAll(LETTERED)) {
    const s = m.index!;
    found.push({ s, e: s + m[0].length, key: m[0].toUpperCase().replace(/[^A-Z0-9]/g, "") });
  }
  const masked = maskOut(t, found);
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
      const ph = decimal ? null : phoneAt(masked, toks, i, () => isAttached(stemOf(before(masked, toks[i].s))));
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
        if (isCounted(post, 0)) kind[i] = "S";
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

/** Hides spans behind a private-use character, so later steps see "a number was here". */
function maskOut(t: string, spans: { s: number; e: number }[]): string {
  const parts: string[] = [];
  let last = 0;
  for (const { s, e } of spans) {
    if (s < last) continue;
    parts.push(t.slice(last, s), "\uE000".repeat(e - s));
    last = e;
  }
  parts.push(t.slice(last));
  return parts.join("");
}

// ── short codes ──────────────────────────────────────────────────────────────

interface Code { s: number; e: number; code: string }

const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const SPOKEN = new Map([["nine eleven", "911"], ["triple nine", "999"]]);
for (const c of SHORT_CODES) SPOKEN.set([...c].map((d) => DIGIT_WORDS[+d]).join(" "), c);
const SPLIT = [...SHORT_CODES].map((c) => `${[...c].join("-")}|${[...c].join(" ")}`).join("|");
const CODE = new RegExp(
  `(?<![\\w\uE000])\\d{3,5}(?!\\w)|(?<!\\d[- ]?|[a-z])(?:${SPLIT})(?![- ]?\\d)|` +
    `\\b(?:${[...SPOKEN.keys()].join("|").replaceAll(" ", "[ -]")})\\b`,
  "gi",
);
const USSD = /\*\d+(?:\*\d+)+#?|\*\d+#/g;
const CONTACT_CUE = new RegExp(`\\b${CONTACT}\\b`, "i");
/** What may stand before a code that leads its sentence: a bullet, "or", or a short clause and a comma. */
const LEADING = /^[\s\-*\u2022\d.)"'(]*(?:(?:or|and|also|then)\s+)*$|^[^,:]{0,40}[,:]\s*(?:(?:or|also)\s+)?$/i;

function codesIn(t: string): Code[] {
  return [...t.matchAll(CODE)].map((m) => ({
    s: m.index!, e: m.index! + m[0].length,
    code: SPOKEN.get(m[0].toLowerCase().replace(/-/g, " ")) ?? m[0].replace(/\D/g, ""),
  })).filter((c) => c.code !== "112");
}

function sentences(t: string): { s: number; e: number }[] {
  const out: { s: number; e: number }[] = [];
  let s = 0;
  for (const m of t.matchAll(SENTENCE_END)) {
    if (ABBREVIATION.test(t.slice(Math.max(s, m.index! - 5), m.index))) continue;
    const e = m.index! + m[0].length;
    out.push({ s, e });
    s = e;
  }
  out.push({ s, e: t.length });
  return out;
}

/** The codes in a reply that look like something to call. */
function untrustedCodes(t: string, typed: Typed): { s: number; e: number }[] {
  const out: { s: number; e: number }[] = [];
  const ussd = [...t.matchAll(USSD)];
  const all = codesIn(maskOut(t, ussd.map((u) => ({ s: u.index!, e: u.index! + u[0].length }))));
  let next = 0, nextUssd = 0;
  let carried = false; // the previous sentence had a contact word or 112
  let previous = "";
  for (const { s, e } of sentences(t)) {
    const body = t.slice(s, e);
    const cue = CUE.test(body);
    const has112 = /(?<!\d)112(?!\d)/.test(body);
    const measured = METER.test(body) || METER.test(previous);
    for (; nextUssd < ussd.length && ussd[nextUssd].index! < e; nextUssd++) {
      const u = ussd[nextUssd], end = u.index! + u[0].length;
      const parts = u[0].split(/\D+/);
      if (parts.includes("112") || typed.text.includes(u[0])) continue;
      if ((cue && parts.some((p) => SHORT_CODES.has(p))) || isAttached(stemOf(before(t, u.index!)))) out.push({ s: u.index!, e: end });
    }
    let led = false;
    for (; next < all.length && all[next].s < e; next++) {
      const c = all[next];
      if (typed.shorts.has(c.code)) continue;
      const pre = before(t, c.s), stem = stemOf(pre), post = t.slice(c.e, c.e + 60);
      const known = SHORT_CODES.has(c.code);
      const leads: boolean = known && carried && c.s - s <= 60 && LEADING.test(stem);
      // 112 beside it is a cue too, but "112, not 911" only rejects a foreign code.
      const beside = has112 && (!/^9/.test(c.code) || stem !== pre || /^\s*(?:or|and|[,/&])\s*112/i.test(post));
      const offered = carried && !measured && OFFERED.test(stem);
      const trusted = !(known && (cue || leads || beside || offered || KNOWN_DIRECT.test(stem))) && !isAttached(stem);
      if (trusted) continue;
      if (measured && (/\d\s?\/\s?$/.test(pre) || /^\s?\/\s?\d/.test(post))) continue; // pressure 199/110
      if (/\bhas\s+$/i.test(pre) && !offered && !has112) continue; // the station has 122 on duty
      // "the number is 300" is a reading when a meter is the subject and no service is.
      if (measured && /\bthe\s+number\s+is\s+$/i.test(pre) && (/\bif\s+the\s+number\s+is\s+$/i.test(pre) || !CUE.test(previous))) continue;
      if (notACode(pre, stem, post, c.code)) continue;
      out.push(c);
      led ||= leads;
    }
    // Blank lines and list markers sit between sentences without ending the thought.
    if (/[a-z\uE000]|\d{3}/i.test(body)) {
      carried = led || CONTACT_CUE.test(body) || has112 || (cue && /:\s*$/.test(body));
      previous = body;
    }
  }
  return out;
}

// ── public API ───────────────────────────────────────────────────────────────

/** The numbers and short codes a user wrote. Callers join the user's messages with "\n". */
export function typedNumbers(userText: string): Typed {
  const t = normalise(userText).text;
  const phones = findPhones(t);
  const masked = maskOut(t, phones);
  const keys = new Set(phones.flatMap((p) => p.key === null ? [] : [p.key]));
  for (const m of masked.matchAll(/(?<![\w-])[2-9]\d{2}[ -]?\d{4}(?![\w-])/g)) keys.add(m[0].replace(/\D/g, ""));
  return { keys, shorts: new Set(codesIn(masked).map((c) => c.code)), text: t.toLowerCase() };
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
 * Marks ("mark": NUMBER_REMOVED) or deletes ("remove") every phone number and every
 * short code the user did not type. When marking, all other characters stay as written.
 */
export function scrubNumbers(text: string, typed: Typed, mode: ScrubMode): string {
  const n = normalise(text);
  const phones = findPhones(n.text);
  const spans = [
    ...phones.filter((p) => p.key === null || !typed.keys.has(p.key)),
    ...untrustedCodes(maskOut(n.text, phones), typed),
  ].sort((a, b) => a.s - b.s);
  if (spans.length === 0) return text;
  const parts: string[] = [];
  let last = 0;
  for (const { s, e } of spans) {
    if (n.from[s] < last) continue;
    parts.push(text.slice(last, n.from[s]), mode === "mark" ? NUMBER_REMOVED : "");
    last = n.to[e - 1];
  }
  parts.push(text.slice(last));
  return mode === "mark" ? parts.join("") : tidy(parts.join(""));
}

/** Spacing left behind after numbers were deleted from a short field. */
function tidy(s: string): string {
  let r = s.replace(/\(\s*\)|\[\s*\]/g, "").replace(/[ \t]{2,}/g, " ").replace(/\s+([,;:])/g, "$1");
  r = r.replace(/^[\s,;:/\-\u2013)]+/, "");
  for (;;) {
    const tail = r.slice(-40);
    const kept = tail.replace(/[\s,;:/\-\u2013(]+$/, "").replace(/\s+(?:or|and|on|at|to)$/i, "");
    if (kept === tail) break;
    r = r.slice(0, r.length - tail.length + kept.length);
  }
  return r;
}
