import { assertEquals } from "jsr:@std/assert@1";
import { classifyByKeywords } from "./keywords.ts";

const CASES: Array<[string, { category: string; severity: string } | null]> = [
  ["Gunmen abduct 5 travellers on Abuja-Kaduna highway", { category: "kidnapping", severity: "warning" }],
  ["Police arrest suspected kidnappers in Ikeja", { category: "kidnapping", severity: "info" }],
  ["Fire guts Balogun market", { category: "fire", severity: "caution" }],
  ["Fire razes 20 shops in Onitsha", { category: "fire", severity: "warning" }],
  ["Residents protest over power outage in Surulere", { category: "unrest_protest", severity: "caution" }],
  ["Flood submerges homes in Lokoja", { category: "flood", severity: "caution" }],
  ["Super Eagles attack sinks Ghana", null],
  ["Coach fires back at critics", null],
  ["Striker shoots Enyimba to victory", null],
  ["Tinubu presents 2027 budget", null],
  ["Truck crashes into shops in Ibadan", { category: "road_incident", severity: "caution" }],
  ["Fire guts cultural centre in Abeokuta", { category: "fire", severity: "caution" }],
  ["Flood destroys cultivated farmland in Kebbi", { category: "flood", severity: "caution" }],
  ["Police fire tear gas on protesters", { category: "unrest_protest", severity: "caution" }],
  ["Gunmen kill 10; police arrest two", { category: "armed_robbery", severity: "warning" }],
  ["Coach bus crash kills 12 on Benin-Ore road", { category: "road_incident", severity: "warning" }],
  ["Herdsmen kill 5 farmers in Benue", { category: "herder_farmer", severity: "warning" }],
  ["Terrorists attack military base", { category: "terrorism", severity: "warning" }],
  ["Bombshell: Senator defects to APC", null],
  ["Bomb blast kills 3 in Maiduguri", { category: "terrorism", severity: "warning" }],
  // police_activity needs a security agency AND an incident word.
  ["PSC APPOINTS FAKOREDE OYO POLICE COMMISSIONER", null],
  ["South-West takes the lead, moves to convert Amotekun, LNSA to State Police", null],
  ["Police Imposes Lagos Travel on Abuja Podcaster for 'Questions' He's Happy to Answer at Home", null],
  ["Kano Police recover AK-47, 150 bundles of fake dollars", { category: "police_activity", severity: "caution" }],
  ["Troops neutralise bandits in Zamfara", { category: "banditry", severity: "caution" }],
  ["Navy seizes tanker, arrests 11 in Akwa Ibom", { category: "police_activity", severity: "info" }],
  ["Amotekun operatives intercept stolen cattle in Oyo", { category: "police_activity", severity: "caution" }],
  // An incident word alone is enough; the agency word is optional.
  ["Residents arrest thief in Ikeja market", { category: "police_activity", severity: "info" }],
  ["Three arrested with fake N287,000, €18,650, $30,200 in Lagos", { category: "police_activity", severity: "info" }],
  ["NDLEA intercepts cocaine at Lagos airport", { category: "police_activity", severity: "caution" }],
];

Deno.test("classifies headlines as specified", () => {
  for (const [headline, expected] of CASES) {
    assertEquals(classifyByKeywords(headline), expected, headline);
  }
});

Deno.test("never returns critical", () => {
  for (const [headline] of CASES) {
    const r = classifyByKeywords(headline);
    assertEquals(r?.severity !== ("critical" as string), true, headline);
  }
});
