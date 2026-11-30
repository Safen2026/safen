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
];

Deno.test("classifies headlines as specified", () => {
  for (const [headline, expected] of CASES) {
    assertEquals(classifyByKeywords(headline), expected, headline);
  }
});

Deno.test("sports headlines are dropped", () => {
  for (
    const h of [
      "Super Eagles attack sinks Ghana",
      "Coach fires back at critics",
      "Striker shoots Enyimba to victory",
    ]
  ) {
    assertEquals(classifyByKeywords(h), null, h);
  }
});

Deno.test("never returns critical", () => {
  for (const [headline] of CASES) {
    const r = classifyByKeywords(headline);
    assertEquals(r?.severity !== ("critical" as string), true, headline);
  }
});
