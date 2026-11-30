import { assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { assertSafeFeedUrl, fetchFeedText, readCapped } from "./fetchFeed.ts";

const FEED = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Robbery in Ikeja</title><link>https://a.ng/one</link></item>
</channel></rss>`;

Deno.test("real seeded feed urls pass validation", () => {
  for (const url of [
    "https://punchng.com/feed/",
    "https://www.vanguardngr.com/feed/",
    "https://www.premiumtimesng.com/feed",
    "https://dailypost.ng/feed/",
  ]) {
    assertSafeFeedUrl(url);
  }
});

Deno.test("internal and non-https feed urls are refused", () => {
  for (const url of [
    "http://punchng.com/feed/",
    "file:///etc/passwd",
    "https://localhost/feed",
    "https://api.localhost/feed",
    "https://127.0.0.1/feed",
    "https://2130706433/feed",
    "https://0x7f.1/feed",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.5/feed",
    "https://[::1]/feed",
    "https://[::ffff:127.0.0.1]/feed",
    "https://kong/feed",
    "https://db.internal/feed",
    "https://printer.local/feed",
    "https://user:pw@punchng.com/feed",
    "https://punchng.com:8443/feed",
    "not a url",
  ]) {
    assertThrows(() => assertSafeFeedUrl(url), Error, undefined, url);
  }
});

Deno.test("readCapped returns a body under the cap", async () => {
  const text = await readCapped(new Response(FEED), 1024 * 1024);
  assertEquals(text, FEED);
});

Deno.test("readCapped refuses a declared oversize body up front", async () => {
  const res = new Response("x", { headers: { "content-length": "999999999" } });
  await assertRejects(() => readCapped(res, 1024), Error, "too large");
});

Deno.test("readCapped aborts a streamed body with no content-length", async () => {
  let pulls = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      pulls++;
      ctrl.enqueue(new Uint8Array(512));
    },
  });
  await assertRejects(() => readCapped(new Response(endless), 4096), Error, "too large");
  assertEquals(pulls < 20, true);
});

Deno.test("redirect to an IP literal is refused", async () => {
  const fetchImpl = (() =>
    Promise.resolve(
      new Response(null, { status: 302, headers: { location: "https://127.0.0.1/x" } }),
    )) as typeof fetch;
  await assertRejects(() => fetchFeedText("https://a.ng/feed", fetchImpl), Error, "IP address");
});

Deno.test("non-2xx throws HTTP status", async () => {
  const fetchImpl = (() => Promise.resolve(new Response("nope", { status: 503 }))) as typeof fetch;
  await assertRejects(() => fetchFeedText("https://a.ng/feed", fetchImpl), Error, "HTTP 503");
});

Deno.test("follows a safe redirect", async () => {
  let calls = 0;
  const fetchImpl = (() => {
    calls++;
    return Promise.resolve(
      calls === 1
        ? new Response(null, { status: 301, headers: { location: "https://b.ng/feed" } })
        : new Response("<rss/>", { status: 200 }),
    );
  }) as typeof fetch;
  assertEquals(await fetchFeedText("https://a.ng/feed", fetchImpl), "<rss/>");
  assertEquals(calls, 2);
});
