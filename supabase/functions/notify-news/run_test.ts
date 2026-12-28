import { assert, assertEquals } from "jsr:@std/assert@1";
import type { ExpoTicket } from "../_shared/expoPush.ts";
import { type NewsRow, type NotifyDeps, runNotify } from "./run.ts";

const NOW = new Date("2026-12-09T12:00:00Z");

const item: NewsRow = {
  id: "n1",
  headline: "Gunmen attack Ikeja market",
  summary: "Police confirm an attack.",
  source_name: "Punch",
  severity: "critical",
  state_code: "LA",
  published_at: "2026-12-09T11:00:00Z",
};

const tok = (n: string) => `ExponentPushToken[${n}]`;
const rec = (id: string) => ({ id, expo_push_token: tok(id), push_enabled: true as boolean | null });

function makeDeps(over: Partial<NotifyDeps> = {}) {
  const calls = { order: [] as string[], sent: [] as Record<string, unknown>[][], cleared: [] as string[][] };
  const deps: NotifyDeps = {
    loadItem: () => Promise.resolve(item),
    listRecipients: () => Promise.resolve([rec("A")]),
    claim: (u) => {
      calls.order.push(`claim:${u}`);
      return Promise.resolve(true);
    },
    send: (m) => {
      calls.order.push("send");
      calls.sent.push(m);
      return Promise.resolve(m.map(() => ({ status: "ok" }) as ExpoTicket));
    },
    clearTokens: (ids) => {
      calls.cleared.push(ids);
      return Promise.resolve();
    },
    now: () => NOW,
    ...over,
  };
  return { deps, calls };
}

Deno.test("unknown id sends nothing", async () => {
  const { deps, calls } = makeDeps({ loadItem: () => Promise.resolve(null) });
  assertEquals(await runNotify("x", deps), { status: "not_found", sent: 0 });
  assertEquals(calls.sent.length, 0);
});

Deno.test("info story is not pushed", async () => {
  let listed = false;
  const { deps } = makeDeps({
    loadItem: () => Promise.resolve({ ...item, severity: "info" }),
    listRecipients: () => {
      listed = true;
      return Promise.resolve([]);
    },
  });
  assertEquals(await runNotify("n1", deps), { status: "not_pushworthy", sent: 0 });
  assert(!listed);
});

Deno.test("no recipients reports no_recipients", async () => {
  const { deps, calls } = makeDeps({ listRecipients: () => Promise.resolve([]) });
  assertEquals(await runNotify("n1", deps), { status: "no_recipients", sent: 0 });
  assertEquals(calls.sent.length, 0);
});

Deno.test("skips push_enabled false and invalid tokens", async () => {
  const { deps, calls } = makeDeps({
    listRecipients: () =>
      Promise.resolve([
        rec("A"),
        { id: "B", expo_push_token: tok("B"), push_enabled: false },
        { id: "C", expo_push_token: null, push_enabled: true },
        { id: "D", expo_push_token: "fcm:abc", push_enabled: true },
      ]),
  });
  const res = await runNotify("n1", deps);
  assertEquals(res, { status: "sent", sent: 1 });
  assertEquals(calls.sent[0].length, 1);
  assertEquals(calls.sent[0][0].to, tok("A"));
});

Deno.test("refused claim skips only that recipient", async () => {
  const { deps, calls } = makeDeps({
    listRecipients: () => Promise.resolve([rec("A"), rec("B"), rec("C")]),
    claim: (u) => Promise.resolve(u !== "B"),
  });
  const res = await runNotify("n1", deps);
  assertEquals(res, { status: "sent", sent: 2 });
  assertEquals(calls.sent[0].map((m) => m.to), [tok("A"), tok("C")]);
});

Deno.test("claims before sending", async () => {
  const { deps, calls } = makeDeps({
    listRecipients: () => Promise.resolve([rec("A"), rec("B")]),
  });
  await runNotify("n1", deps);
  assertEquals(calls.order, ["claim:A", "claim:B", "send"]);
});

Deno.test("message uses news channel, normal priority, DB content", async () => {
  const { deps, calls } = makeDeps();
  await runNotify("n1", deps);
  assertEquals(calls.sent[0][0], {
    to: tok("A"),
    sound: "default",
    title: "Gunmen attack Ikeja market",
    body: "Police confirm an attack.",
    priority: "normal",
    channelId: "news",
    data: { type: "news_alert", newsId: "n1" },
  });
});

Deno.test("dead tokens are cleared", async () => {
  const { deps, calls } = makeDeps({
    listRecipients: () => Promise.resolve([rec("A"), rec("B"), rec("C")]),
    claim: (u) => Promise.resolve(u !== "A"),
    send: (m) =>
      Promise.resolve(m.map((_, i) =>
        i === 1
          ? { status: "error", details: { error: "DeviceNotRegistered" } } as ExpoTicket
          : { status: "ok" } as ExpoTicket
      )),
  });
  const res = await runNotify("n1", deps);
  assertEquals(res, { status: "sent", sent: 1 });
  assertEquals(calls.cleared, [["C"]]);
});

Deno.test("a claim that throws skips only that recipient", async () => {
  const { deps, calls } = makeDeps({
    listRecipients: () => Promise.resolve([rec("A"), rec("B"), rec("C")]),
    claim: (u) => (u === "B" ? Promise.reject(new Error("rpc down")) : Promise.resolve(true)),
  });
  assertEquals(await runNotify("n1", deps), { status: "sent", sent: 2 });
  assertEquals(calls.sent[0].map((m) => m.to), [tok("A"), tok("C")]);
});

Deno.test("recipients are everyone in the story's state", async () => {
  const asked: string[] = [];
  const { deps, calls } = makeDeps({
    listRecipients: (stateCode) => {
      asked.push(stateCode);
      return Promise.resolve([rec("A"), rec("B")]);
    },
  });
  assertEquals(await runNotify("n1", deps), { status: "sent", sent: 2 });
  assertEquals(asked, ["LA"]);
  assertEquals(calls.sent[0].length, 2);
});
