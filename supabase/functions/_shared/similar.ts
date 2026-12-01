// Near-duplicate headline detection. Pure, no I/O.
//
// Two outlets rarely word the same incident identically, so exact-title dedup
// lets one incident through as many cards. These rules merge two stories only
// when their distinctive words overlap strongly. Precision beats recall:
// merging two different incidents hides a real one, which is worse than
// showing a duplicate.

// Tuned on _shared/fixtures/real-headlines-2026-12-01.json (123 real stories).
// At 0.5 every merge in the fixture is a true duplicate. Lowering it to 0.43
// would merge different Kano forest-guard stories; raising it would lose
// genuine duplicates that sit at exactly 0.5.

/** Stories further apart than this are never the same story. */
export const SAME_STORY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Minimum distinctive tokens the two headlines must share. */
export const MIN_SHARED_TOKENS = 3;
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
  "government", "govt", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "dozen", "several", "million", "billion", "breaking", "photo", "video",
  "update", "report",
];

// Nigerian state names (tokenised, stemmed) plus Lagos/Abuja/FCT.
const PLACES = [
  "abia", "adamawa", "akwa", "ibom", "anambra", "bauchi", "bayelsa", "benue", "borno", "cross",
  "river", "delta", "ebonyi", "edo", "ekiti", "enugu", "gombe", "imo", "jigawa", "kaduna", "kano",
  "katsina", "kebbi", "kogi", "kwara", "lagos", "nasarawa", "niger", "ogun", "ondo", "osun", "oyo",
  "plateau", "sokoto", "taraba", "yobe", "zamfara", "abuja", "fct",
];

const SYNONYMS: Record<string, string> = { counterfeit: "fake", counterfeiting: "fake" };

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
    // Size suffixes: 695m → 695, 2bn → 2 (then dropped as a small count).
    const num = /^(\d+)(?:m|bn|k)?$/.exec(raw);
    if (num) {
      if (Number(num[1]) >= 10) out.add(num[1]); // 3, 4 say as little as "three"
      continue;
    }
    const w = SYNONYMS[stem(raw)] ?? stem(raw);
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
}

// A run compares each candidate against up to 1000 stored stories; tokenising
// each title once keeps that well inside the edge function's CPU budget.
const TOKEN_CACHE_MAX = 5000;
const tokenCache = new Map<string, Set<string>>();

function cachedTokens(title: string): Set<string> {
  let tokens = tokenCache.get(title);
  if (!tokens) {
    if (tokenCache.size >= TOKEN_CACHE_MAX) tokenCache.clear();
    tokens = headlineTokens(title);
    tokenCache.set(title, tokens);
  }
  return tokens;
}

export function isSameStory(a: StoryKey, b: StoryKey): boolean {
  if (!a.state_code || a.state_code !== b.state_code) return false;
  const gap = Math.abs(Date.parse(a.published_at) - Date.parse(b.published_at));
  if (!(gap <= SAME_STORY_WINDOW_MS)) return false;
  const ta = cachedTokens(a.title);
  const tb = cachedTokens(b.title);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  if (shared < MIN_SHARED_TOKENS) return false;
  return shared / Math.min(ta.size, tb.size) >= MIN_OVERLAP;
}
