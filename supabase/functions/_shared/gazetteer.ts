export interface ResolvedLocation {
  state_code: string;
  lga_code: string | null;
}

export interface GazetteerTables {
  states: { code: string; name: string }[];
  lgas: { code: string; state_code: string; name: string }[];
  aliases: { alias_norm: string; state_code: string; lga_code: string | null }[];
}

/** Nigerian usage: "Abuja" almost always means the FCT in news copy. */
const STATE_SYNONYMS: Record<string, string> = {
  "abuja": "federal capital territory",
  "fct": "federal capital territory",
  "f c t": "federal capital territory",
  "nasarawa state": "nasarawa",
};

export function normalisePlace(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.,;:'"()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+state$/, "");
}

export function resolveLocations(
  locations: { state: string; lga: string | null; landmark: string | null }[],
  tables: GazetteerTables,
): ResolvedLocation[] {
  const stateByName = new Map(tables.states.map((s) => [normalisePlace(s.name), s.code]));
  const seen = new Set<string>();
  const out: ResolvedLocation[] = [];

  for (const loc of locations) {
    let key = normalisePlace(loc.state);
    key = STATE_SYNONYMS[key] ?? key;
    const stateCode = stateByName.get(key);
    // Never guess a state we were given no evidence for.
    if (!stateCode) continue;

    let lgaCode: string | null = null;

    if (loc.lga) {
      const wanted = normalisePlace(loc.lga);
      lgaCode = tables.lgas.find(
        (l) => l.state_code === stateCode && normalisePlace(l.name) === wanted,
      )?.code ?? null;
    }

    if (!lgaCode && loc.landmark) {
      const wanted = normalisePlace(loc.landmark);
      lgaCode = tables.aliases.find(
        (a) => a.state_code === stateCode && a.alias_norm === wanted,
      )?.lga_code ?? null;
    }

    const dedupKey = `${stateCode}|${lgaCode ?? ""}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({ state_code: stateCode, lga_code: lgaCode });
  }

  return out;
}

const NOT_PLACES = ["niger delta", "republic of niger", "niger republic", "river niger"];

/** Lowercase, punctuation and hyphens to single spaces, so "Eti-Osa" == "eti osa". */
function words(s: string): string {
  return normalisePlace(s).replace(/[^a-z0-9]+/g, " ").trim();
}

interface Compiled {
  stateByPhrase: Map<string, string>;
  /** LGA and alias phrases, pre-normalised, minus empty and state-name phrases. */
  candidates: { phrase: string; state_code: string; lga_code: string | null }[];
}

// Normalising ~800 LGAs per news item was the hot spot; do it once per tables object.
const compiled = new WeakMap<GazetteerTables, Compiled>();

function compile(tables: GazetteerTables): Compiled {
  const hit = compiled.get(tables);
  if (hit) return hit;
  const stateByPhrase = new Map<string, string>();
  for (const s of tables.states) stateByPhrase.set(words(s.name), s.code);
  for (const [synonym, target] of Object.entries(STATE_SYNONYMS)) {
    const code = stateByPhrase.get(words(target));
    if (code) stateByPhrase.set(words(synonym), code);
  }
  const candidates: Compiled["candidates"] = [];
  const add = (raw: string, state_code: string, lga_code: string | null) => {
    const phrase = words(raw);
    // "Abuja" the state is already handled; it is not also the Abuja LGA.
    if (!phrase || stateByPhrase.has(phrase)) return;
    candidates.push({ phrase, state_code, lga_code });
  };
  for (const l of tables.lgas) add(l.name, l.state_code, l.code);
  for (const a of tables.aliases) add(a.alias_norm, a.state_code, a.lga_code);
  const out = { stateByPhrase, candidates };
  compiled.set(tables, out);
  return out;
}

const stopWordCache = new WeakMap<GazetteerTables, ReadonlySet<string>>();

/**
 * Every word of every state name, LGA name and alias, for near-duplicate
 * checks: a shared place says where, not what happened. Numbers are left out
 * ("gra phase 2") because counts are evidence. Cached per tables object.
 */
export function placeStopWords(tables: GazetteerTables): ReadonlySet<string> {
  const hit = stopWordCache.get(tables);
  if (hit) return hit;
  const out = new Set<string>();
  const add = (raw: string) => {
    for (const w of words(raw).split(" ")) if (w && !/\d/.test(w)) out.add(w);
  };
  for (const s of tables.states) add(s.name);
  for (const l of tables.lgas) add(l.name);
  for (const a of tables.aliases) add(a.alias_norm);
  stopWordCache.set(tables, out);
  return out;
}

/**
 * Finds gazetteer places in free text (whole words/phrases only). A state
 * matches by name or synonym. An LGA or alias matches only when its state is
 * also mentioned or is `contextStateCode`; it then replaces that state's bare
 * entry. Results are deduped and ordered by first appearance.
 */
export function matchPlaces(
  text: string,
  tables: GazetteerTables,
  contextStateCode: string | null,
): ResolvedLocation[] {
  // Common phrases that contain a state name but do not refer to that state.
  let haystack = ` ${words(text)} `;
  for (const p of NOT_PLACES) haystack = haystack.replaceAll(` ${p} `, "  ");
  const find = (p: string): number => (p ? haystack.indexOf(` ${p} `) : -1);
  const { stateByPhrase, candidates } = compile(tables);

  const mentioned = new Map<string, number>(); // state code -> first position
  for (const [phrase, code] of stateByPhrase) {
    const pos = find(phrase);
    if (pos < 0) continue;
    if (!mentioned.has(code) || pos < mentioned.get(code)!) mentioned.set(code, pos);
  }

  // The context state is only a fallback: text that names a state is never
  // second-guessed by it.
  const inScope = (stateCode: string) =>
    mentioned.size > 0 ? mentioned.has(stateCode) : stateCode === contextStateCode;

  const hits: { phrase: string; state_code: string; lga_code: string | null; pos: number }[] = [];
  for (const c of candidates) {
    if (!inScope(c.state_code)) continue;
    const pos = find(c.phrase);
    if (pos >= 0) hits.push({ ...c, pos });
  }

  // A phrase that fits LGAs in more than one in-scope state is ambiguous: never guess.
  const statesByPhrase = new Map<string, Set<string>>();
  for (const h of hits) {
    statesByPhrase.set(h.phrase, (statesByPhrase.get(h.phrase) ?? new Set()).add(h.state_code));
  }

  // Where a state has an LGA/alias hit, that more specific entry wins.
  const specific = new Map<string, { state_code: string; lga_code: string | null; pos: number }>();
  for (const h of hits) {
    if (statesByPhrase.get(h.phrase)!.size > 1) continue;
    const key = `${h.state_code}|${h.lga_code ?? ""}`;
    const prev = specific.get(key);
    if (!prev || h.pos < prev.pos) specific.set(key, h);
  }

  const entries = [...specific.values()];
  const withSpecific = new Set(entries.map((e) => e.state_code));
  for (const [code, pos] of mentioned) {
    if (!withSpecific.has(code)) entries.push({ state_code: code, lga_code: null, pos });
  }

  return entries
    .sort((a, b) => a.pos - b.pos)
    .map(({ state_code, lga_code }) => ({ state_code, lga_code }));
}
