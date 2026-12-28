import { assertEquals } from "jsr:@std/assert@1";
import { alertBody, isPushworthy } from "./newsAlert.ts";

const now = new Date("2026-12-09T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const H = 60 * 60 * 1000;

Deno.test("warning with a state, 1 h old, is pushworthy", () => {
  assertEquals(isPushworthy({ severity: "warning", state_code: "LA", published_at: ago(H) }, now), true);
});

Deno.test("story older than 6 h is not pushworthy", () => {
  assertEquals(isPushworthy({ severity: "warning", state_code: "LA", published_at: ago(6 * H + 1000) }, now), false);
});

Deno.test("info and caution are not pushworthy", () => {
  for (const severity of ["info", "caution"]) {
    assertEquals(isPushworthy({ severity, state_code: "LA", published_at: ago(H) }, now), false);
  }
});

Deno.test("no state_code is not pushworthy", () => {
  assertEquals(isPushworthy({ severity: "critical", state_code: null, published_at: ago(H) }, now), false);
});

Deno.test("future-dated story is not pushworthy", () => {
  assertEquals(isPushworthy({ severity: "warning", state_code: "LA", published_at: ago(-H) }, now), false);
});

Deno.test("alertBody uses summary, else Reported by source", () => {
  assertEquals(alertBody({ summary: "Gunmen struck.", source_name: "Punch" }), "Gunmen struck.");
  assertEquals(alertBody({ summary: "", source_name: "Punch" }), "Reported by Punch.");
  assertEquals(alertBody({ summary: null, source_name: "Punch" }), "Reported by Punch.");
});
