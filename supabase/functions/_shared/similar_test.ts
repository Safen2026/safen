import { assert, assertEquals } from "jsr:@std/assert@1";
import { type GazetteerTables, placeStopWords } from "./gazetteer.ts";
import { classifyByKeywords } from "./keywords.ts";
import { headlineTokens, isSameStory, type StoryKey } from "./similar.ts";

interface FixtureRow {
  title: string;
  state: string;
  publishedAt: string;
  source: string;
}

const fixture = JSON.parse(
  await Deno.readTextFile(new URL("./fixtures/real-headlines-2026-12-01.json", import.meta.url)),
) as FixtureRow[];

const category = (title: string) => classifyByKeywords(title)?.category ?? null;

const ROWS: StoryKey[] = fixture
  .map((r) => ({
    title: r.title,
    state_code: r.state,
    published_at: r.publishedAt,
    category: category(r.title),
    lga_code: null,
  }))
  .sort((a, b) => a.published_at.localeCompare(b.published_at));

// The real gazetteer, read from the seed migrations, so the fixture sees the
// same place stop words as production.
async function seedTables(): Promise<GazetteerTables> {
  const sql = (name: string) =>
    Deno.readTextFile(new URL(`../../migrations/${name}`, import.meta.url));
  const q = "'((?:[^']|'')+)'";
  const unq = (s: string) => s.replace(/''/g, "'");
  const states = [...(await sql("20260827120300_gazetteer_seed_states.sql"))
    .matchAll(new RegExp(`\\('([A-Z]{2})',${q}\\)`, "g"))]
    .map((m) => ({ code: m[1], name: unq(m[2]) }));
  const lgas = [...(await sql("20260827120500_gazetteer_seed_lgas.sql"))
    .matchAll(new RegExp(`\\('([A-Z]{2}-[^']+)','([A-Z]{2})',${q}\\)`, "g"))]
    .map((m) => ({ code: m[1], state_code: m[2], name: unq(m[3]) }));
  const aliases = [...(await sql("20260827120550_gazetteer_seed_aliases.sql"))
    .matchAll(new RegExp(`\\(${q},\\s*'([A-Z]{2})',\\s*'([^']+)'\\)`, "g"))]
    .map((m) => ({ alias_norm: unq(m[1]), state_code: m[2], lga_code: m[3] }));
  return { states, lgas, aliases };
}
const TABLES = await seedTables();
// Guard the parse: a format change in the seeds must fail loudly, not shrink the stop list.
assertEquals(
  [TABLES.states.length, TABLES.lgas.length, TABLES.aliases.length],
  [37, 774, 22],
  "seeded states, LGAs, aliases",
);
const PLACE_STOP = placeStopWords(TABLES);

function row(title: string): StoryKey {
  const found = ROWS.find((r) => r.title === title);
  if (!found) throw new Error(`not in fixture: ${title}`);
  return found;
}

const sorted = (s: Set<string>) => [...s].sort();

// ---- Hand-labelled incidents in the 2026-12-01 fixture ----------------------
// Each array is one real incident (every headline reports the same event).
// Headlines not listed are single-headline stories.

const FAKE_JOB = [
  "Lagos: Police bust fake networking gang, arrest three for holding job applicants hostage",
  "Lagos Police Arrest Three Suspects in Fake Job Recruitment Kidnapping Syndicate",
  "Lagos police smash fake networking racket, rescue 165 job seekers",
  "Police raid fake job syndicate, rescue 165 hostages in Lagos",
  "Morning recap: States' borrowing soars by 68%, police bust fake job syndicate in Lagos, other top stories",
  "Police nab three, free 165 lured with fake jobs in Lagos",
  "Police Arrest three over Fake Job Syndicate, rescue 165 Victims in Lagos",
  "Lagos Police Rescue 165 Job Seekers From Fake Recruitment Syndicate, Arrest Three Suspects",
  "Lagos police rescue 165 job seekers from fake recruitment syndicate, arrest three",
  "Police bust fake job syndicate in Lagos, rescue 165 hostages",
  "POLICE RESCUE 165 JOB SEEKERS, ARREST THREE OVER FAKE RECRUITMENT SCAM IN LAGOS",
];
const COUNTERFEIT = [
  "Lagos Police: Arrest 3 Suspects With Counterfeit Currency",
  "Police arrest three with fake Naira, Euros, Dollars in Lagos",
  "Police seize fake Naira, $30,200, €18,650 in Lagos",
  "Police arrest three suspects with fake naira, dollar, euro notes in Lagos",
  "Three arrested for currency counterfeiting in Lagos",
  "Police arrest three, seize N69.5m fake currencies in Lagos",
  "Police Arrest Three With Fake Naira, Forex In Lagos",
  "Lagos Police Arrest Three, Recover Suspected Fake Currencies Worth ₦69.5 Million",
  "Police Arrest Three With Fake Naira, Dollars, Euros In Lagos",
  "Lagos police arrest three suspects with fake naira, euro, dollar notes",
  "Police Nab 3 Suspects with Fake Foreign Currencies in Lagos",
  "Police arrest three over counterfeit currencies in Lagos",
  "Three arrested with fake N287,000, €18,650, $30,200 in Lagos",
  "Lagos police nab 3 for possession of fake naira, Euro and US dollar notes",
  "Lagos Police Arrest Three Over Alleged Counterfeit Naira, Euro, Dollar Notes In Ikorodu",
  "3 Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
  "Three Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
  "Fake Money Bust: Lagos Police Arrest Three, Recover Suspected Counterfeit Naira, Dollars, Euros in Ikorodu",
  "Lagos Police Arrest Three Suspects With Fake 30,200 US Dollars, Counterfeit Euros",
];
const KANO_CONVOY = [
  "PHOTOS: Gov Yusuf’s convoy crashes in Kano",
  "Kano governor Abba Kabir Yusuf's convoy involved in road crash",
  "Kano Governor Abba Yusuf's Convoy Involved In Road Crash During APC Campaign",
  "Kano governor’s convoy crashes on way to campaign venue",
  "Kano Govt Denies Governor’s Convoy Was Involved In Accident",
  "Kano Gov Yusuf’s Convoy Involved in Accident During APC Campaign",
  "Kano govt denies Gov Yusuf’s convoy crashed, says delegation only met accident on way",
  "Kano governor’s convoy involved in accident, several vehicles damaged",
  "Kano govt compensates victims of governor’s convoy accident",
];
const OYO_PSC = [
  "PSC posts new police commissioner to Oyo, charges him to uphold rule of law",
  "PSC Approves Fakorede As New Oyo Police Commissioner -",
  "PSC appoints Fakorede Oyo Commissioner of police",
  "PSC approves CP Fakorede’s posting to Oyo Police Command",
  "Police Commission Posts Fakorede As Oyo CP, Charges Him To Uphold Rule Of Law",
  "PSC names Fakorede new Oyo Police Commissioner",
  "PSC appoints Fakorede as Oyo police commissioner",
  "PSC appoints Fakorede as new Police Commissioner for Oyo",
  "Oyo State gets new commissioner of police",
  "JUST IN: Akin Fakorede now Oyo State Police Commissioner",
  "PSC posts Fakorede to head Oyo Police",
  "Police Service Commission approves CP Fakorede’s posting to Oyo,",
  "PSC APPOINTS FAKOREDE OYO POLICE COMMISSIONER",
];
const KANO_RAID = [
  "Kano police recover AK-47, 150 bundles of fake dollars, 20 cows",
  "Police arrest 149 suspects, recover AK-47, fake dollars in Kano",
  "Kano police arrest 149 suspects, recover 20 cattle",
  "Police arrest 149 suspects, recover 20 cattle in Kano",
  "Kano Police recover AK-47, 150 bundles of fake dollars",
];
const LAGOS_CHURCH_FIRE = [
  "NCPC commiserates with Executive Secretary over Methodist Church Cathedral, Opebi fire incident",
  "NCPC sympathises with Adegbite over fire at Lagos church",
  "Fire Guts Methodist Cathedral in Lagos",
];
const DELTA_AMNESTY = [
  "Amnesty International Identifies Delta APC Leader Who Threatened To Kill Opposition Voters, Condemns Police, DSS For Failing To Take Action",
  "Amnesty International demands police, DSS action against Delta APC youth leader who threatened death to opposition voters",
];
const JIGAWA_INSPECTOR = [
  "Gunmen kill police inspector, cart away rifle in Jigawa",
  "Police inspector shot dead, rifle carted away in Jigawa",
];
const ABUJA_SUICIDE = [
  "Police rescue woman trying to commit suicide in Abuja hotel",
  "Police rescue woman after suspected suicide attempt in Abuja hotel",
];
const ADAMAWA_EXTORTION = [
  "Police arrest officers accused of NIN extortion in Adamawa",
  "Adamawa Police Command arrests 3 officers over alleged extortion",
  "Police arrest officers over alleged extortion in Adamawa",
  "Police arrest officers accused of extorting residents in Adamawa",
];
const ADAMAWA_CUSTODY = [
  "Adamawa Police: Abdulhadi Abba in Protective Custody Amid Threats",
  "Police place man in ‘protective custody’ for ‘raining insults’ on politicians in Adamawa",
];
const KANO_CLASH = [
  "Kano Clash: Defend Yourselves, Kwankwaso Urges Supporters As 8 Arrested",
  "Police Arrest Eight After Kano APC-NDC Clash",
];
const DELTA_UDUERE = [
  "Four arrested over killings during NDC campaign rally in Delta",
  "Delta police arrest 4, declare 14 wanted over Uduere killings",
];

const INCIDENTS: Record<string, string[]> = {
  FAKE_JOB,
  COUNTERFEIT,
  KANO_CONVOY,
  OYO_PSC,
  KANO_RAID,
  LAGOS_CHURCH_FIRE,
  DELTA_AMNESTY,
  JIGAWA_INSPECTOR,
  ABUJA_SUICIDE,
  ADAMAWA_EXTORTION,
  ADAMAWA_CUSTODY,
  KANO_CLASH,
  DELTA_UDUERE,
};

function incidentOf(title: string): string {
  for (const [name, titles] of Object.entries(INCIDENTS)) if (titles.includes(title)) return name;
  return `single:${title}`;
}


/** Pairs from the fixture that must still read as the same story. */
const SAME_STORY_PAIRS: [string, string][] = [
  [
    "Lagos Police Rescue 165 Job Seekers From Fake Recruitment Syndicate, Arrest Three Suspects",
    "Lagos police rescue 165 job seekers from fake recruitment syndicate, arrest three",
  ],
  [
    "Lagos police smash fake networking racket, rescue 165 job seekers",
    "Police raid fake job syndicate, rescue 165 hostages in Lagos",
  ],
  [
    "Police arrest three with fake Naira, Euros, Dollars in Lagos",
    "Police arrest three suspects with fake naira, dollar, euro notes in Lagos",
  ],
  ["Police seize fake Naira, $30,200, €18,650 in Lagos", "Three arrested with fake N287,000, €18,650, $30,200 in Lagos"],
  [
    "3 Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
    "Three Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
  ],
  ["PHOTOS: Gov Yusuf’s convoy crashes in Kano", "Kano governor Abba Kabir Yusuf's convoy involved in road crash"],
  ["Kano police recover AK-47, 150 bundles of fake dollars, 20 cows", "Kano Police recover AK-47, 150 bundles of fake dollars"],
  ["Kano police arrest 149 suspects, recover 20 cattle", "Police arrest 149 suspects, recover 20 cattle in Kano"],
  [
    "NCPC commiserates with Executive Secretary over Methodist Church Cathedral, Opebi fire incident",
    "NCPC sympathises with Adegbite over fire at Lagos church",
  ],
];

/** Incidents the rule must shrink (fewer cards than headlines). */
const MUST_SHRINK = ["FAKE_JOB", "COUNTERFEIT", "KANO_CONVOY", "KANO_RAID", "LAGOS_CHURCH_FIRE"];

/** run.ts's drop rule: keep a story unless it matches an earlier kept one. */
function greedyDedup(rows: StoryKey[]) {
  const kept: StoryKey[] = [];
  const dropped: { row: StoryKey; matched: StoryKey }[] = [];
  for (const r of rows) {
    const matched = kept.find((k) => isSameStory(r, k, PLACE_STOP));
    if (matched) dropped.push({ row: r, matched });
    else kept.push(r);
  }
  return { kept, dropped };
}

// ---- headlineTokens ---------------------------------------------------------

Deno.test("headlineTokens keeps details and every number, drops generic words and states", () => {
  assertEquals(
    sorted(headlineTokens("Lagos Police Arrest Three Suspects With Fake 30,200 US Dollars, Counterfeit Euros")),
    ["3", "30200", "counterfeit", "dollar", "euro", "fake"],
  );
  assertEquals(
    sorted(headlineTokens("Police seize fake Naira, $30,200, €18,650 in Lagos")),
    ["18650", "30200", "dollar", "euro", "fake", "naira", "seize"],
  );
  assertEquals(sorted(headlineTokens("Gunmen kill two, attack Kano and Abuja, FCT")), ["2"]);
  assertEquals(
    sorted(headlineTokens("Police arrest three over counterfeit currencies in Lagos")),
    ["3", "counterfeit", "currency"],
  );
});

Deno.test("headlineTokens drops landmark and election words", () => {
  assertEquals(
    sorted(headlineTokens("Truck crash on Lagos-Ibadan Expressway near Third Mainland Bridge market")),
    ["crash", "ibadan", "third", "truck"],
  );
  assertEquals(
    sorted(headlineTokens("Thugs attack APC campaign rally ahead of 2027 polls")),
    ["ahead", "thug"],
  );
});

Deno.test("headlineTokens takes an extra stop-set", () => {
  assertEquals(sorted(headlineTokens("Fire guts shops in Ikorodu")), ["fire", "gut", "ikorodu", "shop"]);
  assertEquals(sorted(headlineTokens("Fire guts shops in Ikorodu", new Set(["ikorodu"]))), ["fire", "gut", "shop"]);
});

Deno.test("placeStopWords holds state, LGA and alias words but no numbers", () => {
  for (const w of ["lagos", "ikeja", "ikorodu", "ibadan", "lekki", "eti", "osa", "harcourt", "capital"]) {
    assert(PLACE_STOP.has(w), w);
  }
  assert(![...PLACE_STOP].some((w) => /\d/.test(w)), "no numeric stop words");
  assert(placeStopWords(TABLES) === PLACE_STOP, "cached per tables object");
});

// ---- isSameStory: same-story pairs ----------------------------------------------

Deno.test("isSameStory: labelled same-story pairs from the fixture", () => {
  for (const [a, b] of SAME_STORY_PAIRS) {
    assert(isSameStory(row(a), row(b), PLACE_STOP), `${a} | ${b}`);
  }
});

// ---- isSameStory: near misses -----------------------------------------------

const T = "2026-11-30T10:00:00Z";
const T2 = "2026-11-30T20:00:00Z";
const story = (title: string, published_at = T, cat: string | null = "police_activity"): StoryKey => ({
  title,
  state_code: "LA",
  published_at,
  category: cat,
  lga_code: null,
});
const at = (s: StoryKey, published_at: string, state_code = s.state_code): StoryKey => ({
  ...s,
  published_at,
  state_code,
});

// Different incidents that share a place, a template or a landmark. Each pair
// is checked with the SAME category forced on both, so only the wording and
// the vetoes decide; a small extraStop stands in for the gazetteer.
const NEAR_MISS_PAIRS: [string, string][] = [
  ["Truck crash on Lagos-Ibadan Expressway", "Bus crash on Lagos-Ibadan Expressway"],
  [
    "Mercedes-Benz plunges into Lagos Lagoon after collision on Third Mainland Bridge",
    "Man jumps into lagoon from Third Mainland Bridge",
  ],
  ["Tanker fire on Third Mainland Bridge", "Robbers attack motorists on Third Mainland Bridge"],
  ["Police arrest fake doctor at Ikeja hospital", "Police arrest counterfeit drug sellers at Ikeja hospital"],
  ["Gunmen kidnap 12 traders at Ikeja market", "Fire guts 12 shops at Ikeja market"],
  ["Two killed in Ikorodu market fire", "Five killed in Ikorodu market fire"],
  ["Two killed as gunmen attack Ikorodu market", "Five killed as fire razes Ikorodu market"],
  [
    "Thugs attack APC campaign rally in Ikeja ahead of 2027 polls",
    "Police warn against violence at APC campaign rally in Ikeja ahead of 2027 polls",
  ],
  ["Police arrest 3 over robbery in Ikorodu", "Police arrest 4 over cultism in Ikorodu"],
  ["Fake soldier arrested in Lekki", "Counterfeit drugs seized in Lekki"],
  ["Kidnappers abduct pastor on Lagos-Ibadan expressway", "Bus crash kills 5 on Lagos-Ibadan expressway"],
  ["Kidnappers abduct pastor on Lagos-Ibadan expressway", "Kidnappers abduct doctor on Lagos-Ibadan expressway"],
  ["Gunmen abduct Catholic priest in Kaduna", "Gunmen abduct Anglican priest in Kaduna"],
  ["Building collapses in Lagos Island, 3 trapped", "Another building collapses on Lagos Island"],
  ["Police arrest fake police officer in Ikeja market", "Police arrest counterfeit currency dealer in Ikeja market"],
  ["Gunmen kill two in Ikorodu Agric market", "Gunmen kill five in Ikorodu Agric market"],
  ["Police arrest three over robbery in Lagos", "Police arrest three over cultism in Lagos"],
];
const SMALL_STOP = new Set(["ikeja", "ikorodu", "ibadan", "lekki"]);

Deno.test("isSameStory: near-miss pairs stay separate", () => {
  for (const [a, b] of NEAR_MISS_PAIRS) {
    assertEquals(isSameStory(story(a), story(b, T2), SMALL_STOP), false, `${a} | ${b}`);
    assertEquals(isSameStory(story(a), story(b, T2), PLACE_STOP), false, `${a} | ${b} (gazetteer)`);
  }
});

Deno.test("isSameStory: a different category without a 100+ count is not the same story", () => {
  const a = "Lagos police rescue 12 job seekers from fake recruitment syndicate, arrest three";
  assertEquals(isSameStory(story(a), story(a, T2)), true);
  assertEquals(isSameStory(story(a), story(a, T2, "fraud_scam")), false);
  assertEquals(isSameStory(story(a, T, null), story(a, T2, null)), false);
});

Deno.test("isSameStory: a shared count of 100+ plus 2 more tokens crosses categories", () => {
  // Outlets file one incident under different categories.
  assertEquals(
    isSameStory(
      story("POLICE RESCUE 165 JOB SEEKERS, ARREST THREE OVER FAKE RECRUITMENT SCAM IN LAGOS", T, "fraud_scam"),
      story("Lagos Police Rescue 165 Job Seekers From Fake Recruitment Syndicate, Arrest Three Suspects", T2),
    ),
    true,
  );
  assertEquals(
    isSameStory(
      story("Police seize fake Naira, $30,200, €18,650 in Lagos"),
      story("Lagos Police Arrest Three Suspects With Fake 30,200 US Dollars, Counterfeit Euros", T2, "fraud_scam"),
    ),
    true,
  );
  // Every other guard still applies on the cross-category path.
  const a = story("Police rescue 165 job seekers from fake recruitment syndicate", T, "fraud_scam");
  const b = story("Police rescue 165 job seekers from fake recruitment syndicate", T2, "kidnapping");
  assertEquals(isSameStory(a, b), true);
  assertEquals(isSameStory(a, { ...b, state_code: "OG" }), false);
  assertEquals(isSameStory(a, at(b, "2026-12-01T12:00:00Z")), false);
  assertEquals(isSameStory({ ...a, lga_code: "LA-ikeja" }, { ...b, lga_code: "LA-eti-osa" }), false);
  assertEquals(isSameStory(a, { ...b, title: `${b.title}, another raid feared` }), false);
  assertEquals(isSameStory(a, { ...b, category: null }), false);
});

Deno.test("isSameStory: cross-category needs more than a shared big number", () => {
  // Shares only 150 once place words are gone.
  assertEquals(
    isSameStory(
      story("Police arrest 150 suspects in Lagos raid"),
      story("Fire destroys 150 shops in Lagos market", T2, "fire"),
      SMALL_STOP,
    ),
    false,
  );
  // A year is not a count: 2026 plus three shared words, different categories.
  assertEquals(
    isSameStory(
      story("Fire guts Balogun traders plaza, 2026 stock lost", T, "fire"),
      story("Balogun plaza traders protest 2026 levy", T2, "unrest_protest"),
    ),
    false,
  );
});

Deno.test("isSameStory: follow-up words veto a merge", () => {
  const base = "Gunmen kidnap 12 traders at Oshodi bus park in Lagos";
  for (const w of ["another", "fresh", "again", "renewed", "second"]) {
    const other = `${base}, ${w} attack feared`;
    assertEquals(isSameStory(story(base), story(other, T2)), false, other);
  }
});

// Small counts and a template are all these share once places are stripped.
const SMALL_NUMBER_PAIRS: [string, string][] = [
  ["Gunmen kill two in Ikorodu, abduct 3", "Gunmen kill two in Epe, abduct 3"],
  ["Bus crash kills one on Eko Bridge", "Truck crash kills one on Eko Bridge"],
  ["Tanker fire at Ojuelegba, 3 dead", "Tanker fire at Iyana Ipaja, 3 dead"],
  ["Trailer crushes 3 to death at Ojota", "Trailer crushes 3 to death at Ketu"],
  ["Tanker fire on Otedola bridge, 3 dead", "Tanker fire on Kara bridge, 3 dead"],
];
const LAGOS_PLACES = new Set(["ikorodu", "epe", "eko", "ojuelegba", "iyana", "ipaja", "ojota", "ketu", "otedola", "kara"]);

Deno.test("isSameStory: shared small numbers are not evidence", () => {
  for (const [a, b] of SMALL_NUMBER_PAIRS) {
    assertEquals(isSameStory(story(a), story(b, T2), LAGOS_PLACES), false, `${a} | ${b}`);
    assertEquals(isSameStory(story(a), story(b, T2), PLACE_STOP), false, `${a} | ${b} (gazetteer)`);
  }
});

Deno.test("isSameStory: shared numbers of 10 or more are evidence", () => {
  // Only "149", "20" and "cattle" are shared evidence beyond "recover".
  assertEquals(
    isSameStory(story("Kano police arrest 149 suspects, recover 20 cattle"), story("Police arrest 149 suspects, recover 20 cattle in Kano", T2)),
    true,
  );
  assertEquals(
    isSameStory(story("Police rescue 165 job seekers from fake syndicate"), story("165 job seekers freed from fake syndicate", T2)),
    true,
  );
});

Deno.test("isSameStory: two different LGAs are never the same story", () => {
  const title = "Police rescue 165 job seekers from fake recruitment syndicate";
  const a = { ...story(title), lga_code: "LA-ikeja" };
  assertEquals(isSameStory(a, { ...story(title, T2), lga_code: "LA-ikeja" }), true);
  assertEquals(isSameStory(a, { ...story(title, T2), lga_code: null }), true);
  assertEquals(isSameStory(a, { ...story(title, T2), lga_code: "LA-eti-osa" }), false);
});

Deno.test("isSameStory: numbers that disagree veto a merge", () => {
  assertEquals(
    isSameStory(story("Gunmen kill two traders at Oshodi bus park"), story("Gunmen kill five traders at Oshodi bus park", T2)),
    false,
  );
  assertEquals(
    isSameStory(story("Gunmen kill two traders at Oshodi bus park"), story("Gunmen kill 2 traders at Oshodi bus park", T2)),
    true,
  );
});

Deno.test("isSameStory: different road accidents stay separate", () => {
  const a = row("One dead, two injured in three Lagos road accidents");
  const b = row("One dies, driver injured in Lagos-Ibadan Expressway auto crash");
  assertEquals(isSameStory(a, b, PLACE_STOP), false);
  assertEquals(isSameStory(at(a, b.published_at), b, PLACE_STOP), false);
});

Deno.test("isSameStory: Rivers APC campaign director matches no other story", () => {
  const rivers = row("Gunmen kill APC campaign director in Rivers community");
  for (const other of ROWS) {
    if (other === rivers) continue;
    // Force same state, time and category so only the wording decides.
    const forced = { ...at(other, rivers.published_at, "RI"), category: rivers.category };
    assertEquals(isSameStory(rivers, forced, PLACE_STOP), false, other.title);
  }
});

Deno.test("isSameStory: Kano forest-guard stories are different stories", () => {
  const charge = row("Protect our communities against bandits, Gov Yusuf charges forest guards");
  for (const t of ["Yusuf Hails Tinubu On National Forest Guards, Backs State Police", "Kano recruits 1,000 forest guards to fight bandits, kidnappers"]) {
    const other = { ...row(t), category: charge.category };
    assertEquals(isSameStory(charge, other, PLACE_STOP), false, t);
  }
});

Deno.test("isSameStory: same wording, different state", () => {
  const a = story("Police raid fake job syndicate, rescue 165 hostages");
  assertEquals(isSameStory(a, { ...a, state_code: "OG" }), false);
  assertEquals(isSameStory(a, { ...a, state_code: null }), false);
  assertEquals(isSameStory({ ...a, state_code: null }, { ...a, state_code: null }), false);
});

Deno.test("isSameStory: same wording, 30 h apart vs 23 h apart", () => {
  const a = story("Police raid fake job syndicate, rescue 165 hostages", "2026-11-30T00:00:00Z");
  assertEquals(isSameStory(a, at(a, "2026-12-01T06:00:00Z")), false);
  assertEquals(isSameStory(a, at(a, "2026-11-30T23:00:00Z")), true);
});

// ---- Whole fixture ------------------------------------------------------------

Deno.test("fixture: greedy dedup merges only within labelled incidents", () => {
  const { dropped } = greedyDedup(ROWS);
  for (const { row, matched } of dropped) {
    assertEquals(incidentOf(row.title), incidentOf(matched.title), `${row.title} -> ${matched.title}`);
  }
});

Deno.test("fixture: greedy dedup shrinks the labelled incidents and keeps distinct stories", () => {
  assertEquals(ROWS.length, 123);
  assertEquals(new Set(ROWS.map((r) => r.title)).size, 123);
  const { kept } = greedyDedup(ROWS);
  const keptTitles = new Set(kept.map((r) => r.title));

  assert(kept.length <= 110, `survivors ${kept.length}`);
  for (const name of MUST_SHRINK) {
    const titles = INCIDENTS[name];
    const left = titles.filter((t) => keptTitles.has(t)).length;
    assert(left < titles.length, `${name}: ${left} of ${titles.length} left`);
  }

  for (
    const t of [
      "One dead, two injured in three Lagos road accidents",
      "One dies, driver injured in Lagos-Ibadan Expressway auto crash",
      "Gunmen kill APC campaign director in Rivers community",
      "Police launch search after gunmen kill inspector, flee with his rifle",
      "Mercedes-Benz plunges into Lagos Lagoon after collision on Third Mainland Bridge",
      "Protect our communities against bandits, Gov Yusuf charges forest guards",
      "Yusuf Hails Tinubu On National Forest Guards, Backs State Police",
      "Kano recruits 1,000 forest guards to fight bandits, kidnappers",
      "Police Arrest 10 Suspects, Recover Counterfeit Dollars, Weapons",
    ]
  ) {
    assert(keptTitles.has(t), `should survive: ${t}`);
  }
});
