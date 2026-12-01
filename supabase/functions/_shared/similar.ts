// Near-duplicate headline detection. Pure, no I/O.
//
// Two outlets rarely word the same incident identically, so exact-title dedup
// lets one incident through as many cards. These rules merge two stories only
// when their distinctive words overlap strongly. Precision beats recall:
// merging two different incidents hides a real one, which is worse than
// showing a duplicate.

// Two stories merge only when ALL hold: same state, same category (or a
// shared non-year count of 100+ with 2 more shared tokens), not two
// different LGAs, published within 24 h, no follow-up word (another, fresh,
// ...), numbers that agree when both carry numbers, at least 3 shared
// distinctive tokens, and an overlap coefficient of at least 0.5. Places and
// landmarks never count as shared evidence: they say where, not what
// happened. Small numbers (under 10) feed the number veto but are not
// evidence on their own: "3 dead" is shared by many different fires.
//
// 0.5 was tuned on _shared/fixtures/real-headlines-2026-12-01.json (123 real
// stories); 0.43 would merge different Kano forest-guard stories.

/** Stories further apart than this are never the same story. */
export const SAME_STORY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Minimum distinctive tokens the two headlines must share (numbers under 10 excluded). */
export const MIN_SHARED_TOKENS = 3;
/** Numbers below this veto a merge when they disagree but never count as shared evidence. */
export const MIN_EVIDENCE_NUMBER = 10;
/** Different categories may merge only on a shared count at least this big (years excluded)... */
export const CROSS_CATEGORY_MIN_NUMBER = 100;
/** ...plus at least this many other shared tokens. */
export const CROSS_CATEGORY_MIN_OTHER_TOKENS = 2;
/** Minimum overlap coefficient |A∩B| / min(|A|,|B|). */
export const MIN_OVERLAP = 0.5;

const STOPWORDS = [
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "from", "with", "by", "over", "after",
  "before", "as", "and", "or", "but", "is", "are", "was", "were", "be", "been", "being", "has",
  "have", "had", "it", "its", "his", "her", "him", "he", "she", "they", "them", "their", "we",
  "our", "you", "your", "i", "who", "whom", "which", "that", "this", "these", "those", "into",
  "during", "amid", "against", "about", "up", "out", "off", "not", "no", "only", "more", "than",
  "yet", "how", "why", "what", "when", "where", "all", "some", "other", "also", "just", "now",
  "new", "say", "says", "said", "while", "under", "near", "via", "per", "will", "would", "can",
  "could", "may", "might", "should", "must", "do", "does", "did", "so", "if", "then", "there",
  "here", "very", "us",
];

// Words almost every crime/security headline shares; they say nothing about
// which incident it is. Listed after plural stemming.
const GENERIC = [
  "police", "policeman", "policemen", "command", "cp", "officer", "operative", "security",
  "agency", "army", "troop", "soldier", "navy", "dss", "nscdc", "arrest", "arrested", "arresting",
  "suspect", "suspected", "allegedly", "alleged", "reportedly", "nab", "nabbed", "gunman",
  "gunmen", "kill", "killed", "killing", "killer", "attack", "attacked", "dead", "death", "die",
  "died", "injured", "rescue", "rescued", "victim", "man", "men", "woman", "women",
  "person", "people", "resident", "community", "state", "nigeria", "nigerian", "federal",
  "government", "govt", "dozen", "several", "million", "billion", "breaking", "photo", "video",
  "update", "report",
  // Landmarks: two incidents on the same bridge or in the same market are
  // still two incidents.
  "expressway", "highway", "road", "street", "bridge", "mainland", "island", "lagoon", "market",
  "junction", "estate", "village", "town", "city", "area", "hospital", "airport", "park",
  "motor", "garage",
  // Election vocabulary every campaign story shares.
  "apc", "pdp", "lp", "campaign", "rally", "poll", "polls", "election", "2027",
];

// Nigerian state names (tokenised, stemmed) plus Lagos/Abuja/FCT.
const PLACES = [
  "abia", "adamawa", "akwa", "ibom", "anambra", "bauchi", "bayelsa", "benue", "borno", "cross",
  "river", "delta", "ebonyi", "edo", "ekiti", "enugu", "gombe", "imo", "jigawa", "kaduna", "kano",
  "katsina", "kebbi", "kogi", "kwara", "lagos", "nasarawa", "niger", "ogun", "ondo", "osun", "oyo",
  "plateau", "sokoto", "taraba", "yobe", "zamfara", "abuja", "fct",
];

const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5",
  six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
};

/** A follow-up word means a new event, not a re-report of the old one. */
const FOLLOW_UP = /\b(?:another|fresh|again|renewed|second)\b/i;

const DROP = new Set([...STOPWORDS, ...GENERIC, ...PLACES]);

/** Crude plural stem: currencies→currency, clashes→clash, dollars→dollar. */
function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (/(?:ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Distinctive tokens of a headline. `extraStop` adds words to drop (e.g. LGA names). */
export function headlineTokens(title: string, extraStop?: ReadonlySet<string>): Set<string> {
  const text = title
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1") // 30,200 → 30200
    .replace(/(\d)\.(?=\d)/g, "$1") // 69.5 → 695
    // Currency marks become words, so "$30,200" and "30,200 US dollars" agree.
    .replace(/(?:₦|\bn)(?=\d)/g, " naira ")
    .replace(/\$/g, " dollar ")
    .replace(/€/g, " euro ")
    .replace(/£/g, " pound ");
  const out = new Set<string>();
  for (const raw of text.split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    // Every number is evidence ("two killed" vs "five killed"). Size
    // suffixes go: 695m → 695.
    const num = /^(\d+)(?:m|bn|k)?$/.exec(NUMBER_WORDS[raw] ?? raw);
    if (num) {
      if (!DROP.has(num[1])) out.add(num[1]);
      continue;
    }
    const w = stem(raw);
    if (w.length < 2 || DROP.has(w) || DROP.has(raw) || extraStop?.has(w) || extraStop?.has(raw)) {
      continue;
    }
    out.add(w);
  }
  return out;
}

export interface StoryKey {
  title: string;
  state_code: string | null;
  published_at: string;
  category: string | null;
  lga_code: string | null;
}

// A run compares each candidate against up to 1000 stored stories; tokenising
// each title once keeps that well inside the edge function's CPU budget.
const TOKEN_CACHE_MAX = 5000;
const NO_EXTRA: ReadonlySet<string> = new Set();
const tokenCaches = new WeakMap<ReadonlySet<string>, Map<string, Set<string>>>();

function cachedTokens(title: string, extraStop: ReadonlySet<string>): Set<string> {
  let cache = tokenCaches.get(extraStop);
  if (!cache) tokenCaches.set(extraStop, cache = new Map());
  let tokens = cache.get(title);
  if (!tokens) {
    if (cache.size >= TOKEN_CACHE_MAX) cache.clear();
    tokens = headlineTokens(title, extraStop);
    cache.set(title, tokens);
  }
  return tokens;
}

const isNumber = (t: string) => /^\d+$/.test(t);
const isEvidence = (t: string) => !isNumber(t) || Number(t) >= MIN_EVIDENCE_NUMBER;
/** A count specific enough to tie stories across categories: 100+, and not a year. */
const isAnchorNumber = (t: string) => {
  if (!isNumber(t)) return false;
  const n = Number(t);
  return n >= CROSS_CATEGORY_MIN_NUMBER && !(n >= 1900 && n <= 2100);
};

/** `extraStop`: gazetteer place words (state, LGA, alias), never evidence. */
export function isSameStory(
  a: StoryKey,
  b: StoryKey,
  extraStop: ReadonlySet<string> = NO_EXTRA,
): boolean {
  if (!a.state_code || a.state_code !== b.state_code) return false;
  if (!a.category || !b.category) return false;
  if (a.lga_code && b.lga_code && a.lga_code !== b.lga_code) return false;
  const gap = Math.abs(Date.parse(a.published_at) - Date.parse(b.published_at));
  if (!(gap <= SAME_STORY_WINDOW_MS)) return false;
  if (FOLLOW_UP.test(a.title) || FOLLOW_UP.test(b.title)) return false;
  const ta = cachedTokens(a.title, extraStop);
  const tb = cachedTokens(b.title, extraStop);
  // Both give counts and none agree: different incidents.
  let sharedNumbers = 0;
  for (const t of ta) if (isNumber(t) && tb.has(t)) sharedNumbers++;
  if (!sharedNumbers && [...ta].some(isNumber) && [...tb].some(isNumber)) return false;
  // Evidence excludes small numbers, on both the shared count and the sizes.
  const ea = [...ta].filter(isEvidence);
  const eb = [...tb].filter(isEvidence);
  const sharedTokens = ea.filter((t) => tb.has(t));
  const shared = sharedTokens.length;
  if (shared < MIN_SHARED_TOKENS) return false;
  // Outlets file one incident under different categories ("scam" vs
  // "syndicate"). Cross that line only on a shared count of 100+ that is not
  // a year, backed by at least 2 other shared tokens.
  if (a.category !== b.category) {
    const anchors = sharedTokens.filter(isAnchorNumber);
    if (!anchors.length || shared - anchors.length < CROSS_CATEGORY_MIN_OTHER_TOKENS) return false;
  }
  return shared / Math.min(ea.length, eb.length) >= MIN_OVERLAP;
}
