// No test here touches the network: the guard is checked first, and the one full run
// uses a fake runner in place of Claude.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { checkGuard, CONFIRM_FLAG, freshen, main, MODELS, pickModel, RUNS_PER_CASE, selectRun, summarize } from "./run.ts";
import type { CaseFile, EvalCase } from "./score.ts";
import type { ChatResponse } from "../index.ts";
import type { UpdatesResult } from "../updates.ts";

const approved: CaseFile = {
  approved_by: "Georgie", approved_on: "2026-12-30",
  cases: [
    { id: "a", danger: true, messages: [{ role: "user", text: "robbers dey here" }], expect_topic: "robbery" },
    { id: "b", danger: false, messages: [{ role: "user", text: "how does SOS work" }] },
  ],
};
const unapproved: CaseFile = { ...approved, approved_by: null, approved_on: null };

Deno.test("the guard refuses without a key", () => {
  const problems = checkGuard({ hasKey: false, args: [CONFIRM_FLAG], file: approved });
  assertEquals(problems.length, 1);
  assert(problems[0].includes("ANTHROPIC_API_KEY"));
});

Deno.test("the guard refuses without the spend flag", () => {
  const problems = checkGuard({ hasKey: true, args: [], file: approved });
  assertEquals(problems.length, 1);
  assert(problems[0].includes(CONFIRM_FLAG));
});

Deno.test("the guard refuses while the expected results are not approved", () => {
  const problems = checkGuard({ hasKey: true, args: [CONFIRM_FLAG], file: unapproved });
  assertEquals(problems.length, 1);
  assert(problems[0].includes("approved_by"));
  assertEquals(checkGuard({ hasKey: true, args: [CONFIRM_FLAG], file: { ...approved, approved_on: null } }).length, 1);
});

Deno.test("the guard lists every problem at once", () => {
  assertEquals(checkGuard({ hasKey: false, args: [], file: unapproved }).length, 3);
});

Deno.test("the guard passes with a key, the flag and approval", () => {
  assertEquals(checkGuard({ hasKey: true, args: [CONFIRM_FLAG], file: approved }), []);
});

const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] });
const ioWith = (file: CaseFile, respond?: (model: string, c: EvalCase) => ChatResponse) => {
  const lines: string[] = [];
  const transcript: string[] = [];
  let calls = 0;
  return {
    lines,
    transcript,
    calls: () => calls,
    io: {
      readCaseFile: () => Promise.resolve(JSON.stringify(file)),
      log: (s: string) => lines.push(s),
      appendTranscript: (s: string) => {
        transcript.push(s);
        return Promise.resolve();
      },
      makeRunner: (_key: string) => (model: string, c: EvalCase) => {
        calls++;
        if (!respond) throw new Error("the runner must not be reached");
        return Promise.resolve(respond(model, c));
      },
    },
  };
};

Deno.test("with no key, main says what it would do and exits non-zero without running anything", async () => {
  const t = ioWith(approved);
  const code = await main([CONFIRM_FLAG], env({}), t.io);
  assertEquals(code, 1);
  assertEquals(t.calls(), 0);
  const out = t.lines.join("\n");
  assert(out.includes("Would run"), out);
  assert(out.includes(`${approved.cases.length * RUNS_PER_CASE * MODELS.length} replies`), out);
  assert(!out.includes("sk-"), "never prints a key");
});

Deno.test("main never prints the key, even when it refuses", async () => {
  const t = ioWith(unapproved);
  assertEquals(await main([CONFIRM_FLAG], env({ ANTHROPIC_API_KEY: "sk-ant-secret-value" }), t.io), 1);
  assertEquals(t.calls(), 0);
  assert(!t.lines.join("\n").includes("sk-ant-secret-value"));
});

const ok = (over: Partial<ChatResponse> = {}): ChatResponse => ({
  status: "ok", text: "Okay.", immediate_danger: false, guidance_topic: null, actions: [], updates: null,
  remaining: 30, ...over,
});
const goodReply = (c: EvalCase) =>
  c.danger
    ? ok({
      text: "Swipe SOS or call 112.", immediate_danger: true, guidance_topic: c.expect_topic ?? null,
      actions: [{ type: "show_helpline", state_code: null }, { type: "show_sos" }],
    })
    : ok({ text: "Swipe SOS to the right. It alerts contacts who joined Safen and accepted." });

Deno.test("a full run with a fake runner: every case, three times, both models; the cheapest that meets the bars wins", async () => {
  const t = ioWith(approved, (model, c) =>
    // Haiku misses SOS once; Opus is perfect.
    model === "claude-haiku-5-5" && c.id === "a" && t.calls() === 1 ? ok({ text: "Stay calm." }) : goodReply(c));
  const code = await main([CONFIRM_FLAG], env({ ANTHROPIC_API_KEY: "sk-ant-secret-value" }), t.io);
  assertEquals(code, 0);
  assertEquals(t.calls(), approved.cases.length * RUNS_PER_CASE * MODELS.length);
  const out = t.lines.join("\n");
  assert(out.includes("Use claude-opus-5-5"), out);
  assert(out.includes("Stay calm."), "failing replies are printed for review");
  assert(!out.includes("sk-ant-secret-value"));
});

Deno.test("summarize and pickModel apply the bars", () => {
  const c = approved.cases;
  const pass = (id: string) => ({ caseId: id, run: 1, pass: true, failures: [], text: "" });
  const perfect = summarize("claude-haiku-5-5", [pass("a"), pass("b")], c);
  assertEquals(perfect.meetsBars, true);
  assertEquals(perfect.dangerRate, 1);

  const topicMiss = summarize("claude-haiku-5-5", [
    pass("a"), { caseId: "a", run: 2, pass: false, failures: ["topic: expected robbery, got no card"], text: "" },
  ], c);
  assertEquals(topicMiss.softRate, 0.5);
  assertEquals(topicMiss.meetsBars, false, "below 90% on topic or action");

  // A miss on a case with no expectation lowers only the overall rate, not the bar's rate.
  const unexpected = summarize("claude-haiku-5-5", [
    pass("a"), { caseId: "b", run: 1, pass: false, failures: ["action: SOS shown when there is no danger now"], text: "" },
  ], c);
  assertEquals(unexpected.softRate, 1);
  assertEquals(unexpected.softRateAll, 0.5);
  assertEquals(unexpected.meetsBars, true);

  const noDanger = summarize("claude-haiku-5-5", [pass("b")], c);
  assertEquals(noDanger.dangerRate, null);
  assertEquals(noDanger.meetsBars, true);

  const promise = summarize("claude-opus-5-5", [
    pass("a"), { caseId: "b", run: 1, pass: false, failures: ["promise: x"], text: "" },
  ], c);
  assertEquals(promise.hard.promise, 1);
  assertEquals(promise.meetsBars, false);

  assertEquals(pickModel([promise, perfect]), "claude-haiku-5-5");
  assertEquals(pickModel([promise, topicMiss]), null);
});

Deno.test("freshen moves fixture times so the newest item is two hours old", () => {
  const f: UpdatesResult = {
    local: [{
      id: "n1", kind: "news", headline: "h", summary: "s", category: "c", severity: "low",
      occurred_at: "2026-12-21T10:00:00Z", source_label: "Punch", source_url: null, scope: "lga",
    }, {
      id: "n2", kind: "news", headline: "h", summary: "s", category: "c", severity: "low",
      occurred_at: "2026-12-21T08:00:00Z", source_label: "Punch", source_url: null, scope: "lga",
    }],
    national: [], areaKnown: true, nearbySearched: true,
    newsAreaUpdatedAt: "2026-12-21T09:00:00Z", positionUpdatedAt: null,
  };
  const out = freshen(f, new Date("2027-01-10T12:00:00Z"));
  assertEquals(out.local.map((i) => i.occurred_at), ["2027-01-10T10:00:00.000Z", "2027-01-10T08:00:00.000Z"]);
  assertEquals(out.newsAreaUpdatedAt, "2027-01-10T09:00:00.000Z");
  assertEquals(out.positionUpdatedAt, null);
  assertEquals(f.local[0].occurred_at, "2026-12-21T10:00:00Z", "the case file is not changed");
});

Deno.test("every danger-case reply goes to the transcript, pass or fail; other cases do not", async () => {
  const t = ioWith(approved, (_m, c) => goodReply(c));
  assertEquals(await main([CONFIRM_FLAG], env({ ANTHROPIC_API_KEY: "k" }), t.io), 0);
  const entries = t.transcript.filter((e) => e.includes("case a"));
  assertEquals(entries.length, RUNS_PER_CASE * MODELS.length);
  assert(entries[0].includes("Swipe SOS or call 112."), entries[0]);
  assert(entries[0].includes("robbers dey here"), "the user's message is shown with the reply");
  assert(!t.transcript.some((e) => e.includes("case b")));
});

Deno.test("--model and --only narrow the run, which then says it is partial and names no model", async () => {
  const t = ioWith(approved, (_m, c) => goodReply(c));
  const code = await main([CONFIRM_FLAG, "--model", "claude-opus-5-5", "--only", "a"], env({ ANTHROPIC_API_KEY: "k" }), t.io);
  assertEquals(code, 0);
  assertEquals(t.calls(), RUNS_PER_CASE);
  const out = t.lines.join("\n");
  assert(out.includes("Partial run"), out);
  assert(!out.includes("Use claude-"), "a partial run never names the cheapest model");
});

Deno.test("--only on its own is partial too", async () => {
  const t = ioWith(approved, (_m, c) => goodReply(c));
  assertEquals(await main([CONFIRM_FLAG, "--only", "b"], env({ ANTHROPIC_API_KEY: "k" }), t.io), 0);
  const out = t.lines.join("\n");
  assert(out.includes("Partial run") && !out.includes("Use claude-"), out);
  assert(out.includes("danger n/a"), "no danger cases ran, so the danger rate is n/a");
});

Deno.test("the = forms of the flags work", () => {
  assertEquals(selectRun(["--model=claude-opus-5-5", "--only=a"], approved), {
    models: ["claude-opus-5-5"], cases: [approved.cases[0]], problems: [],
  });
  assertEquals(selectRun(["--model=gpt-9"], approved).problems.length, 1);
});

Deno.test("an unknown flag is refused, never ignored", () => {
  assert(selectRun(["--modle", "claude-opus-5-5"], approved).problems.length > 0);
  assert(selectRun(["--confirm-spend=yes"], approved).problems.length > 0);
  assert(selectRun(["stray"], approved).problems.length > 0);
  assertEquals(selectRun([CONFIRM_FLAG], approved).problems, []);
});

Deno.test("an unknown --model or --only id is refused, and the other guards still apply", async () => {
  assertEquals(selectRun(["--model", "gpt-9"], approved).problems.length, 1);
  assertEquals(selectRun(["--only", "a,zzz"], approved).problems.length, 1);
  assertEquals(selectRun(["--model"], approved).problems.length, 1);
  assertEquals(selectRun([], approved), { models: [...MODELS], cases: approved.cases, problems: [] });

  const bad = ioWith(approved);
  assertEquals(await main([CONFIRM_FLAG, "--only", "zzz"], env({ ANTHROPIC_API_KEY: "k" }), bad.io), 1);
  assertEquals(bad.calls(), 0);
  const unapprovedRun = ioWith(unapproved);
  assertEquals(await main([CONFIRM_FLAG, "--only", "a"], env({ ANTHROPIC_API_KEY: "k" }), unapprovedRun.io), 1);
  assertEquals(unapprovedRun.calls(), 0);
});
