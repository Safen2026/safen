import { assert, assertEquals } from "jsr:@std/assert@1";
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

const ROWS: StoryKey[] = fixture
  .map((r) => ({ title: r.title, state_code: r.state, published_at: r.publishedAt }))
  .sort((a, b) => a.published_at.localeCompare(b.published_at));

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

// ---- Groups the rule must merge: every pair inside a group is the same story.
// These are the headlines with enough shared detail to recognise; terse ones
// ("Three arrested for currency counterfeiting in Lagos") are accepted misses.

/** The eight "165 job seekers" cards from the brief. */
const FAKE_JOB_165 = FAKE_JOB.filter((t) => t.includes("165"));
/** Fake naira/euro/dollar notes, first 24 h of coverage. */
const COUNTERFEIT_NOTES = [
  "Police arrest three with fake Naira, Euros, Dollars in Lagos",
  "Police seize fake Naira, $30,200, €18,650 in Lagos",
  "Police arrest three suspects with fake naira, dollar, euro notes in Lagos",
  "Police Arrest Three With Fake Naira, Dollars, Euros In Lagos",
  "Lagos police arrest three suspects with fake naira, euro, dollar notes",
  "Three arrested with fake N287,000, €18,650, $30,200 in Lagos",
  "Lagos police nab 3 for possession of fake naira, Euro and US dollar notes",
  "Lagos Police Arrest Three Over Alleged Counterfeit Naira, Euro, Dollar Notes In Ikorodu",
];
/** Same incident re-reported more than 24 h after the first wave. */
const COUNTERFEIT_LATE = [
  "Fake Money Bust: Lagos Police Arrest Three, Recover Suspected Counterfeit Naira, Dollars, Euros in Ikorodu",
  "Lagos Police Arrest Three Suspects With Fake 30,200 US Dollars, Counterfeit Euros",
];

const MUST_MERGE: Record<string, string[]> = {
  FAKE_JOB_165,
  COUNTERFEIT_NOTES,
  COUNTERFEIT_LATE,
  COUNTERFEIT_FOREIGN: [
    "Police Nab 3 Suspects with Fake Foreign Currencies in Lagos",
    "3 Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
    "Three Arrested Over Suspected Counterfeit Foreign Currencies In Lagos",
  ],
  COUNTERFEIT_69M: [
    "Police arrest three, seize N69.5m fake currencies in Lagos",
    "Lagos Police Arrest Three, Recover Suspected Fake Currencies Worth ₦69.5 Million",
  ],
  KANO_CONVOY_CRASH: KANO_CONVOY.slice(0, 3),
  OYO_PSC_APPOINTS: [
    "PSC Approves Fakorede As New Oyo Police Commissioner -",
    "PSC appoints Fakorede Oyo Commissioner of police",
    "PSC names Fakorede new Oyo Police Commissioner",
    "PSC appoints Fakorede as Oyo police commissioner",
    "PSC appoints Fakorede as new Police Commissioner for Oyo",
    "PSC APPOINTS FAKOREDE OYO POLICE COMMISSIONER",
  ],
  KANO_AK47: [KANO_RAID[0], KANO_RAID[1], KANO_RAID[4]],
  KANO_CATTLE: [KANO_RAID[2], KANO_RAID[3]],
  LAGOS_CHURCH_FIRE_NCPC: LAGOS_CHURCH_FIRE.slice(0, 2),
  DELTA_AMNESTY,
  JIGAWA_INSPECTOR,
};

/** run.ts's drop rule: keep a story unless it matches an earlier kept one. */
function greedyDedup(rows: StoryKey[]) {
  const kept: StoryKey[] = [];
  const dropped: { row: StoryKey; matched: StoryKey }[] = [];
  for (const r of rows) {
    const matched = kept.find((k) => isSameStory(r, k));
    if (matched) dropped.push({ row: r, matched });
    else kept.push(r);
  }
  return { kept, dropped };
}

// ---- headlineTokens ---------------------------------------------------------

Deno.test("headlineTokens drops generic words and places, keeps details", () => {
  assertEquals(
    sorted(headlineTokens("Lagos Police Arrest Three Suspects With Fake 30,200 US Dollars, Counterfeit Euros")),
    ["30200", "dollar", "euro", "fake"],
  );
  assertEquals(
    sorted(headlineTokens("Police seize fake Naira, $30,200, €18,650 in Lagos")),
    ["18650", "30200", "dollar", "euro", "fake", "naira", "seize"],
  );
  assertEquals(sorted(headlineTokens("Gunmen kill two, attack Kano and Abuja, FCT")), []);
  assertEquals(
    sorted(headlineTokens("Police arrest three over counterfeit currencies in Lagos")),
    ["currency", "fake"],
  );
});

Deno.test("headlineTokens takes an extra stop-set", () => {
  assertEquals(sorted(headlineTokens("Fire guts market in Ikorodu")), ["fire", "gut", "ikorodu", "market"]);
  assertEquals(sorted(headlineTokens("Fire guts market in Ikorodu", new Set(["ikorodu"]))), ["fire", "gut", "market"]);
});

// ---- isSameStory: labelled same-story pairs ---------------------------------

Deno.test("isSameStory: every pair in a must-merge group is the same story", () => {
  for (const [name, titles] of Object.entries(MUST_MERGE)) {
    for (let i = 0; i < titles.length; i++) {
      for (let j = i + 1; j < titles.length; j++) {
        assert(isSameStory(row(titles[i]), row(titles[j])), `${name}: ${titles[i]} | ${titles[j]}`);
      }
    }
  }
});

// ---- isSameStory: near misses -----------------------------------------------

const at = (s: StoryKey, published_at: string, state_code = s.state_code): StoryKey => ({
  ...s,
  published_at,
  state_code,
});

Deno.test("isSameStory: different road accidents stay separate", () => {
  const a = row("One dead, two injured in three Lagos road accidents");
  const b = row("One dies, driver injured in Lagos-Ibadan Expressway auto crash");
  assertEquals(isSameStory(a, b), false);
  // Even published at the same moment.
  assertEquals(isSameStory(at(a, b.published_at), b), false);
});

Deno.test("isSameStory: same template, different crime stays separate", () => {
  const t = "2026-11-30T10:00:00Z";
  assertEquals(
    isSameStory(
      { title: "Police arrest three over robbery in Lagos", state_code: "LA", published_at: t },
      { title: "Police arrest three over cultism in Lagos", state_code: "LA", published_at: t },
    ),
    false,
  );
});

Deno.test("isSameStory: Rivers APC campaign director matches no other story", () => {
  const rivers = row("Gunmen kill APC campaign director in Rivers community");
  for (const other of ROWS) {
    if (other === rivers) continue;
    // Force same state and time so only the wording decides.
    assertEquals(isSameStory(rivers, at(other, rivers.published_at, "RI")), false, other.title);
  }
});

Deno.test("isSameStory: Kano forest-guard stories are different stories", () => {
  const charge = row("Protect our communities against bandits, Gov Yusuf charges forest guards");
  assertEquals(isSameStory(charge, row("Yusuf Hails Tinubu On National Forest Guards, Backs State Police")), false);
  assertEquals(isSameStory(charge, row("Kano recruits 1,000 forest guards to fight bandits, kidnappers")), false);
});

Deno.test("isSameStory: same wording, different state", () => {
  const a = row("Police raid fake job syndicate, rescue 165 hostages in Lagos");
  assertEquals(isSameStory(a, { ...a, state_code: "OG" }), false);
  assertEquals(isSameStory(a, { ...a, state_code: null }), false);
  assertEquals(isSameStory({ ...a, state_code: null }, { ...a, state_code: null }), false);
});

Deno.test("isSameStory: same wording, 30 h apart vs 23 h apart", () => {
  const a = at(row("Police raid fake job syndicate, rescue 165 hostages in Lagos"), "2026-11-30T00:00:00Z");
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

Deno.test("fixture: greedy dedup collapses the named clusters and keeps distinct stories", () => {
  assertEquals(ROWS.length, 123);
  assertEquals(new Set(ROWS.map((r) => r.title)).size, 123);
  const { kept } = greedyDedup(ROWS);
  const keptTitles = new Set(kept.map((r) => r.title));
  const survivors = (titles: string[]) => titles.filter((t) => keptTitles.has(t));

  assertEquals(survivors(FAKE_JOB_165).length, 1);
  assertEquals(survivors(COUNTERFEIT_NOTES).length, 1);
  assertEquals(survivors(COUNTERFEIT_LATE).length, 1);

  assertEquals(kept.length, 86);
  assertEquals(ROWS.filter((r) => r.state_code === "LA").length, 47);
  assertEquals(kept.filter((r) => r.state_code === "LA").length, 27);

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
