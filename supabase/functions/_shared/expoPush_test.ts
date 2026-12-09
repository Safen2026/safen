import { assertEquals } from "jsr:@std/assert@1";
import { deadTokenRecipients, type ExpoTicket, sendInBatches } from "./expoPush.ts";

Deno.test("batches of 100", async () => {
  const sizes: number[] = [];
  const fakeFetch = (_url: string | URL | Request, init?: RequestInit) => {
    const batch = JSON.parse(init!.body as string) as unknown[];
    sizes.push(batch.length);
    return Promise.resolve(Response.json({ data: batch.map(() => ({ status: "ok" })) }));
  };
  const messages = Array.from({ length: 150 }, (_, i) => ({ to: `ExponentPushToken[${i}]` }));
  const tickets = await sendInBatches(messages, fakeFetch as typeof fetch);
  assertEquals(sizes, [100, 50]);
  assertEquals(tickets.length, 150);
});

Deno.test("non-2xx batch yields error tickets", async () => {
  const fakeFetch = () => Promise.resolve(new Response("nope", { status: 500 }));
  const tickets = await sendInBatches([{ to: "a" }, { to: "b" }], fakeFetch as typeof fetch);
  assertEquals(tickets, [{ status: "error" }, { status: "error" }]);
});

Deno.test("deadTokenRecipients picks DeviceNotRegistered only", () => {
  const tickets: ExpoTicket[] = [
    { status: "ok", id: "1" },
    { status: "error", details: { error: "DeviceNotRegistered" } },
    { status: "error", details: { error: "MessageTooBig" } },
    { status: "error" },
    { status: "error", details: { error: "DeviceNotRegistered" } },
  ];
  assertEquals(deadTokenRecipients(["a", "b", "c", "d", "e"], tickets), ["b", "e"]);
});
