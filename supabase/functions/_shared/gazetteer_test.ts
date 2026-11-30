import { assertEquals } from "jsr:@std/assert@1";
import { type GazetteerTables, matchPlaces, normalisePlace, resolveLocations } from "./gazetteer.ts";

const tables: GazetteerTables = {
  states: [
    { code: "LA", name: "Lagos" },
    { code: "KN", name: "Kano" },
    { code: "KD", name: "Kaduna" },
    { code: "FC", name: "Federal Capital Territory" },
    { code: "OY", name: "Oyo" },
    { code: "NI", name: "Niger" },
    { code: "DE", name: "Delta" },
  ],
  lgas: [
    { code: "LA-ikeja", state_code: "LA", name: "Ikeja" },
    { code: "LA-eti-osa", state_code: "LA", name: "Eti-Osa" },
    { code: "KN-fagge", state_code: "KN", name: "Fagge" },
    { code: "KD-zaria", state_code: "KD", name: "Zaria" },
    { code: "FC-abuja", state_code: "FC", name: "Abuja" },
    { code: "OY-surulere", state_code: "OY", name: "Surulere" },
    { code: "LA-surulere", state_code: "LA", name: "Surulere" },
  ],
  aliases: [
    { alias_norm: "allen avenue", state_code: "LA", lga_code: "LA-ikeja" },
    { alias_norm: "wuse ii", state_code: "FC", lga_code: "FC-abuja" },
    { alias_norm: "sabon gari", state_code: "KN", lga_code: "KN-fagge" },
    { alias_norm: "sabon gari", state_code: "KD", lga_code: "KD-zaria" },
  ],
};

Deno.test("normalises case, whitespace and punctuation", () => {
  assertEquals(normalisePlace("  Allen   Avenue,  "), "allen avenue");
  assertEquals(normalisePlace("Eti-Osa"), "eti-osa");
});

Deno.test("resolves an exact state and LGA", () => {
  assertEquals(
    resolveLocations([{ state: "Lagos", lga: "Ikeja", landmark: null }], tables),
    [{ state_code: "LA", lga_code: "LA-ikeja" }],
  );
});

Deno.test("resolves state-only when the LGA is absent", () => {
  assertEquals(
    resolveLocations([{ state: "Lagos", lga: null, landmark: null }], tables),
    [{ state_code: "LA", lga_code: null }],
  );
});

Deno.test("a landmark alias supplies the LGA", () => {
  assertEquals(
    resolveLocations([{ state: "Lagos", lga: null, landmark: "Allen Avenue" }], tables),
    [{ state_code: "LA", lga_code: "LA-ikeja" }],
  );
});

Deno.test("state context disambiguates Sabon Gari", () => {
  assertEquals(
    resolveLocations([{ state: "Kano", lga: null, landmark: "Sabon Gari" }], tables),
    [{ state_code: "KN", lga_code: "KN-fagge" }],
  );
  assertEquals(
    resolveLocations([{ state: "Kaduna", lga: null, landmark: "Sabon Gari" }], tables),
    [{ state_code: "KD", lga_code: "KD-zaria" }],
  );
});

Deno.test("Abuja maps to the FCT", () => {
  assertEquals(
    resolveLocations([{ state: "Abuja", lga: null, landmark: "Wuse II" }], tables),
    [{ state_code: "FC", lga_code: "FC-abuja" }],
  );
});

Deno.test("an unknown state resolves to nothing — never a guess", () => {
  assertEquals(
    resolveLocations([{ state: "Atlantis", lga: "Nowhere", landmark: null }], tables),
    [],
  );
});

Deno.test("an unknown LGA still yields the state", () => {
  assertEquals(
    resolveLocations([{ state: "Lagos", lga: "Nowhere", landmark: null }], tables),
    [{ state_code: "LA", lga_code: null }],
  );
});

Deno.test("duplicate resolutions are collapsed", () => {
  assertEquals(
    resolveLocations([
      { state: "Lagos", lga: "Ikeja", landmark: null },
      { state: "Lagos", lga: "Ikeja", landmark: "Allen Avenue" },
    ], tables),
    [{ state_code: "LA", lga_code: "LA-ikeja" }],
  );
});

Deno.test("an empty locations array resolves to empty", () => {
  assertEquals(resolveLocations([], tables), []);
});

Deno.test("matchPlaces: LGA plus its mentioned state resolves to the LGA only", () => {
  assertEquals(
    matchPlaces("Gunmen attack residents in Ikeja, Lagos", tables, null),
    [{ state_code: "LA", lga_code: "LA-ikeja" }],
  );
});

Deno.test("matchPlaces: a bare LGA needs the context state", () => {
  assertEquals(matchPlaces("Robbery in Ikeja", tables, "LA"), [
    { state_code: "LA", lga_code: "LA-ikeja" },
  ]);
  assertEquals(matchPlaces("Robbery in Ikeja", tables, null), []);
  assertEquals(matchPlaces("Robbery in Ikeja", tables, "KN"), []);
});

Deno.test("matchPlaces: Abuja is the FCT state, not the Abuja LGA", () => {
  assertEquals(matchPlaces("Flood in Abuja", tables, null), [
    { state_code: "FC", lga_code: null },
  ]);
  assertEquals(matchPlaces("Flood in the FCT", tables, null), [
    { state_code: "FC", lga_code: null },
  ]);
  assertEquals(matchPlaces("Protest in Federal Capital Territory", tables, null), [
    { state_code: "FC", lga_code: null },
  ]);
});

Deno.test("matchPlaces: context resolves an ambiguous LGA name", () => {
  assertEquals(matchPlaces("Clash in Surulere", tables, "OY"), [
    { state_code: "OY", lga_code: "OY-surulere" },
  ]);
  assertEquals(matchPlaces("Clash in Surulere", tables, "LA"), [
    { state_code: "LA", lga_code: "LA-surulere" },
  ]);
  assertEquals(matchPlaces("Clash in Surulere", tables, null), []);
});

Deno.test("matchPlaces: several states, in order of first appearance", () => {
  assertEquals(matchPlaces("Kano and Kaduna", tables, null), [
    { state_code: "KN", lga_code: null },
    { state_code: "KD", lga_code: null },
  ]);
  assertEquals(matchPlaces("Kaduna and Kano", tables, null), [
    { state_code: "KD", lga_code: null },
    { state_code: "KN", lga_code: null },
  ]);
});

Deno.test("matchPlaces: whole words only", () => {
  assertEquals(matchPlaces("Ikejaville estate", tables, "LA"), []);
  assertEquals(matchPlaces("Lagosian traders", tables, null), []);
});

Deno.test("matchPlaces: hyphenated names match with or without the hyphen", () => {
  assertEquals(matchPlaces("Fire in Eti-Osa, Lagos", tables, null), [
    { state_code: "LA", lga_code: "LA-eti-osa" },
  ]);
  assertEquals(matchPlaces("Fire in Eti Osa", tables, "LA"), [
    { state_code: "LA", lga_code: "LA-eti-osa" },
  ]);
});

Deno.test("matchPlaces: aliases need state evidence and disambiguate by it", () => {
  assertEquals(matchPlaces("Kidnap near Allen Avenue", tables, "LA"), [
    { state_code: "LA", lga_code: "LA-ikeja" },
  ]);
  assertEquals(matchPlaces("Attack at Sabon Gari, Kaduna", tables, null), [
    { state_code: "KD", lga_code: "KD-zaria" },
  ]);
  assertEquals(matchPlaces("Attack at Sabon Gari", tables, null), []);
});

Deno.test("matchPlaces: duplicates collapse and empty text yields nothing", () => {
  assertEquals(matchPlaces("Lagos, Lagos and Lagos State", tables, null), [
    { state_code: "LA", lga_code: null },
  ]);
  assertEquals(matchPlaces("", tables, "LA"), []);
});

Deno.test("matchPlaces: context never contradicts a state named in the text", () => {
  assertEquals(matchPlaces("Clash in Surulere, Lagos", tables, "OY"), [
    { state_code: "LA", lga_code: "LA-surulere" },
  ]);
  assertEquals(matchPlaces("Clash in Surulere", tables, "OY"), [
    { state_code: "OY", lga_code: "OY-surulere" },
  ]);
});

Deno.test("matchPlaces: a phrase fitting several mentioned states is dropped", () => {
  assertEquals(matchPlaces("Sabon Gari tension between Kano and Kaduna", tables, null), [
    { state_code: "KN", lga_code: null },
    { state_code: "KD", lga_code: null },
  ]);
  assertEquals(matchPlaces("Clash in Surulere, Lagos and Oyo", tables, null), [
    { state_code: "LA", lga_code: null },
    { state_code: "OY", lga_code: null },
  ]);
});

Deno.test("matchPlaces: phrases that merely contain a state name are not places", () => {
  assertEquals(matchPlaces("Militants attack pipeline in Niger Delta", tables, null), []);
  assertEquals(matchPlaces("Flood in Republic of Niger", tables, null), []);
  assertEquals(matchPlaces("Niger Republic border closed", tables, null), []);
  assertEquals(matchPlaces("Boat capsizes on River Niger", tables, null), []);
  assertEquals(matchPlaces("Bandits attack Minna, Niger State", tables, null), [
    { state_code: "NI", lga_code: null },
  ]);
  assertEquals(matchPlaces("Niger Delta militants raid Niger State", tables, null), [
    { state_code: "NI", lga_code: null },
  ]);
});
