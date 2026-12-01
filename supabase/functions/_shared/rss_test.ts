import { assertEquals } from "jsr:@std/assert@1";
import { parseFeed, stripHtml } from "./rss.ts";

const rss2 = await Deno.readTextFile(
  new URL("./fixtures/rss2-sample.xml", import.meta.url),
);
const google = await Deno.readTextFile(
  new URL("./fixtures/google-news-search.xml", import.meta.url),
);
const atom = await Deno.readTextFile(
  new URL("./fixtures/atom-sample.xml", import.meta.url),
);

Deno.test("parses RSS 2.0 items", () => {
  const items = parseFeed(rss2);
  assertEquals(items.length, 2);
  assertEquals(items[0].title, "Police repel robbery attempt on Allen Avenue, Ikeja");
  assertEquals(items[0].url, "https://example.ng/allen-avenue-robbery/?utm_source=rss");
});

Deno.test("strips HTML from descriptions", () => {
  const items = parseFeed(rss2);
  assertEquals(items[0].summary, "Officers repelled an attack in Ikeja, Lagos State.");
});

Deno.test("normalises pubDate to ISO 8601", () => {
  const items = parseFeed(rss2);
  assertEquals(items[0].publishedAt, "2026-08-27T07:30:00.000Z");
});

Deno.test("a missing pubDate yields null, not a crash and not Date.now()", () => {
  const items = parseFeed(rss2);
  assertEquals(items[1].publishedAt, null);
});

Deno.test("parses Atom entries including href links", () => {
  const items = parseFeed(atom);
  assertEquals(items.length, 1);
  assertEquals(items[0].url, "https://example.ng/kaduna-highway");
  assertEquals(items[0].publishedAt, "2026-08-27T09:15:00.000Z");
});

Deno.test("malformed XML returns an empty array rather than throwing", () => {
  assertEquals(parseFeed("<rss><channel><item>"), []);
});

Deno.test("an item with no link is dropped", () => {
  const xml = `<rss version="2.0"><channel><item><title>No link</title></item></channel></rss>`;
  assertEquals(parseFeed(xml), []);
});

Deno.test("google item: sourceName from <source>, suffix stripped, summary empty", () => {
  const items = parseFeed(google);
  assertEquals(items.length, 3);
  assertEquals(items[0].sourceName, "LEADERSHIP Newspapers");
  assertEquals(
    items[0].title,
    "HomeWork Group, Africa Hands Over 14 Maisonettes In Ikeja GRA, Lagos",
  );
  assertEquals(items[0].summary, "");
});

Deno.test("outlet item: sourceName null, title untouched", () => {
  const items = parseFeed(rss2);
  assertEquals(items[0].sourceName, null);
  assertEquals(items[0].title, "Police repel robbery attempt on Allen Avenue, Ikeja");
});

Deno.test("title containing ' - ' mid-text is not cut when source differs", () => {
  const xml = `<rss version="2.0"><channel><item>
<title>Ikeja - Agege road closed - Vanguard</title>
<link>https://example.ng/a</link>
<source url="https://vanguardngr.com">Vanguard</source>
</item><item>
<title>Ikeja - Agege road closed</title>
<link>https://example.ng/b</link>
<source url="https://thesun.ng">The Sun Nigeria</source>
</item></channel></rss>`;
  const items = parseFeed(xml);
  assertEquals(items[0].title, "Ikeja - Agege road closed");
  assertEquals(items[1].title, "Ikeja - Agege road closed");
  assertEquals(items[1].sourceName, "The Sun Nigeria");
});

Deno.test("stripHtml decodes numeric and common named entities", () => {
  assertEquals(stripHtml("Troops&#8217; counteroffensive"), "Troops’ counteroffensive");
  assertEquals(stripHtml("Troops&#x2019; counteroffensive"), "Troops’ counteroffensive");
  assertEquals(stripHtml("Bus crash &ndash; NSIB"), "Bus crash – NSIB");
  assertEquals(
    stripHtml("&lsquo;a&rsquo; &ldquo;b&rdquo; c&mdash;d e&hellip; it&apos;s x&nbsp;y 1 &lt; 2 &gt; 0 &quot;q&quot;"),
    "‘a’ “b” c—d e… it's x y 1 < 2 > 0 \"q\"",
  );
});

Deno.test("stripHtml decodes &amp; last, so an escaped entity stays literal", () => {
  assertEquals(stripHtml("Troops&amp;#8217; counteroffensive"), "Troops&#8217; counteroffensive");
  assertEquals(stripHtml("Fish &amp; chips"), "Fish & chips");
});

Deno.test("stripHtml leaves surrogate code points as raw text", () => {
  // A lone surrogate would make Postgres reject the whole upsert batch.
  assertEquals(stripHtml("bad &#xD800; title"), "bad &#xD800; title");
  assertEquals(stripHtml("bad &#55357; title"), "bad &#55357; title");
});

Deno.test("parseFeed decodes entities in titles", () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>` +
    `<title>Troops&#8217; counteroffensive repels bandits &#8211; DHQ</title>` +
    `<link>https://example.ng/a</link><description></description>` +
    `<pubDate>Sun, 29 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
  assertEquals(parseFeed(xml)[0].title, "Troops’ counteroffensive repels bandits – DHQ");
});
