// Getting prices inside the app: from nothing to a chart, stopping, problems, and during a replay. The source is a
// stand-in with one minute a day. Run with `make verify`.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start, until } from "./browser.mjs";
import { ONE_MINUTE } from "./minute.mjs";

const history = mkdtempSync(join(tmpdir(), "chronex-fetch-"));
/** How the source behaves now: how slow it is, and which status it gives to the next requests. */
const source = { delay: 0, refuse: 0, broken: false, asked: 0 };
let server, app, page;

before(async () => {
  server = createServer((_, reply) => {
    source.asked++;
    setTimeout(() => {
      if (source.broken) return reply.writeHead(500).end("closed");
      if (source.refuse > 0) return source.refuse--, reply.writeHead(source.refuse % 2 ? 429 : 503).end("<html>");
      reply.end(ONE_MINUTE);
    }, source.delay);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  app = await start(history, ["--source", `http://127.0.0.1:${server.address().port}`, "--retry-wait", "0.02"]);
  page = app.page;
  await page.fresh(app.url);
});
after(async () => {
  await app?.close();
  server?.close();
  rmSync(history, { recursive: true, force: true });
});

const WINDOW = ".price-data";
const text = () => page.text(WINDOW);
const says = (words, ms) => until(`"${words}"`, async () => (await text())?.includes(words), ms);
const press = (name, inside = WINDOW) =>
  page.run(`[...document.querySelectorAll(${JSON.stringify(`${inside} button`)})].find((b) => b.innerText.includes(${JSON.stringify(name)}) || b.title.startsWith(${JSON.stringify(name)})).click()`);
const state = async () => (await fetch(`${app.url}/api/history`)).json();
const symbols = async () => (await fetch(`${app.url}/api/symbols`)).json();
const savedDays = () => readdirSync(join(history, "partial/EUR_USD")).filter((f) => f.endsWith(".csv.gz")).length;
/** The source has one minute a day. On weekends the market is closed then. */
const minutes = async () => (await (await fetch(`${app.url}/api/candles?symbol=EUR_USD&tf=1m&before=${Math.floor(Date.now() / 1000)}&limit=5000`)).json()).candles;
async function noGaps() {
  const times = (await minutes()).map(([time]) => time);
  assert.ok(times.length > 10, `${times.length} days`);
  const days = (i) => (new Date(times[i] * 1000).getUTCDay() === 1 ? 3 : 1);
  assert.ok(times.every((time, i) => !i || time - times[i - 1] === days(i) * 86400), "no day is missing in between");
}
const years = (first) => (Date.now() / 1000 - first) / 86400 / 365.25;

test("without prices the window is there, and can't be closed", async () => {
  await says("Get prices to start");
  await press("Dukascopy");
  await says("Fetch");
  assert.equal(await page.run(`document.querySelector('[aria-checked="true"]').innerText.includes("3 years")`), true);
  await page.key("Escape");
  assert.match(await text(), /Get prices to start/);
  assert.equal(await page.run(`document.querySelector("${WINDOW} header button")`), null);
});

test("stopping puts the finished days on the chart and doesn't look like success", async () => {
  source.delay = 20;
  await press("XAUUSD");
  // The last one can't be left out.
  await press("EURUSD");
  assert.deepEqual(await page.run(`[...document.querySelectorAll(".pairs button")].map((b) => b.ariaPressed)`), ["true", "false"]);
  await press("1 year");
  await press("Fetch");
  await until("some days", async () => (await state()).share > 0.1, 20_000);
  await press("Stop");
  await until("the chart", () => page.run(`document.querySelector(".legend .title") !== null`), 20_000);
  assert.equal(await page.run(`document.querySelector("${WINDOW}")`), null);
  const list = await symbols();
  assert.deepEqual(list.map((s) => s.symbol), ["EUR_USD"]);
  assert.ok(years(list[0].last) < 0.02, "the newest ones");
  assert.ok(years(list[0].first) > 0.03 && years(list[0].first) < 0.9, "and only a part");
  await noGaps();
  await press("Price data", ".right");
  await says("Stopped.");
  assert.doesNotMatch(await text(), /Done/);
});

test("a source that breaks is a problem, and the next try goes on from there", async () => {
  const saved = savedDays();
  source.broken = true;
  await press("Fetch");
  await says("It didn't finish.", 20_000);
  assert.match(await text(), /500: closed/);
  assert.ok(savedDays() >= saved);
  source.broken = false;
});

test("the bar only goes forward, tells the time left, and ends with all of it", async () => {
  source.delay = 40;
  source.asked = 0;
  const saved = savedDays() + (await minutes()).length;
  await page.run(`window.seen = []; window.watch = setInterval(() => {
    const bar = document.querySelector("${WINDOW} .track div");
    if (bar) seen.push([bar.getBoundingClientRect().width, document.querySelector("${WINDOW}").innerText]);
  }, 50)`);
  await press("Fetch");
  await says("left", 20_000);
  await says("Done.", 60_000);
  const seen = await page.run(`clearInterval(watch); seen`);
  const widths = seen.map(([width]) => width);
  assert.ok(widths.every((w, i) => !i || w >= widths[i - 1] - 0.01), "never back");
  assert.ok(new Set(widths.map(Math.round)).size > 30, "in small steps");
  assert.ok(widths[0] > 0 || widths.some((w) => w > 0));
  assert.ok(seen.some(([, text]) => /About \d+ seconds left|A few seconds left/.test(text)), "the time left");
  const list = await symbols();
  assert.deepEqual(list.map((s) => s.symbol), ["EUR_USD"], "only the chosen pair");
  for (const { first, last } of list) assert.ok(years(first) > 0.97 && years(first) < 1.01 && years(last) < 0.02, `${first} ${last}`);
  assert.ok(source.asked <= (314 - saved) * 2 + 20, `${source.asked} requests: saved days are not asked for again`);
  await page.key("Escape");
  assert.equal(await page.run(`document.querySelector("${WINDOW}")`), null);
});

test("answers that take longer than the time between two questions still count", async () => {
  await page.reload();
  await until("the chart", () => page.run(`!!document.querySelector(".price-button button")`));
  await page.run(`(() => {
    window.quick = fetch;
    window.fetch = async (...ask) => {
      const reply = await quick(...ask);
      // Only the questions about how far it is.
      if (String(ask[0]).endsWith("/api/history") && !ask[1]?.method) await new Promise((done) => setTimeout(done, 800));
      return reply;
    };
    document.querySelector(".price-button button").click();
  })()`);
  source.delay = 150;
  await press("3 years");
  await press("Fetch");
  await until("the bar moves", () => page.run(`parseFloat(document.querySelector("${WINDOW} .track div")?.style.width ?? 0) > 0`), 15_000);
  await press("Stop");
  await says("Stopped.", 15_000);
  source.delay = 40;
  await page.reload();
  await until("the chart again", () => page.run(`!!document.querySelector(".price-button button")`));
});

test("the other pair can be added later", async () => {
  source.delay = 5;
  await press("Price data", ".right");
  await says("1 year Already here");
  await press("XAUUSD");
  await says("1 year About 14 MB");
  await press("1 year");
  await press("Fetch");
  await says("Stop"); // Until then it still tells how the last one ended.
  await says("Done.", 60_000);
  assert.deepEqual((await symbols()).map((s) => s.symbol), ["EUR_USD", "XAU_USD"]);
  await page.key("Escape");
});

test("during a replay it adds older prices, waits out a refusal, and the replay stays where it was", async () => {
  const [{ first, last }] = await symbols();
  const made = await (
    await fetch(`${app.url}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Kept", symbol: "EUR_USD", start: Math.floor((first + last) / 2) }),
    })
  ).json();
  await page.fresh(app.url, { symbol: "EUR_USD", tf: "D", replay: made.id });
  await until("the replay", () => page.run(`document.querySelector(".account") !== null`));
  const now = async () => (await (await fetch(`${app.url}/api/sessions`)).json()).find((s) => s.id === made.id).now;
  const before = await now();

  source.delay = 5;
  // Keep refusing until the UI has observed the backoff.
  source.refuse = Infinity;
  await press("Price data", ".right");
  await says("EURUSD");
  assert.match(await text(), /1 year Already here/);
  await press("3 years");
  const requests = await page.record();
  await press("Fetch");
  try { await says("The source is busy", 10_000); } finally { source.refuse = 0; }
  // The app can be used meanwhile, and the button tells how far it is.
  await page.key("Escape");
  assert.equal(await page.run(`document.querySelector("${WINDOW}")`), null);
  await until("the button", () => page.run(`/fetching \\d+%/.test(document.querySelector(".price-button button").title)`));
  await until("the end", async () => (await state()).result === "done", 90_000);
  await until("the new candles", () => requests.some((r) => r.url.includes(`/sessions/${made.id}/candles`) && r.done));
  assert.equal(await page.run(`document.querySelector(".account") !== null`), true);
  assert.equal(await now(), before);
  assert.ok(years((await symbols())[0].first) > 2.97);
  for (const { url, answer } of requests.filter((r) => r.url.includes("candles") && r.done)) {
    assert.ok(url.includes(`/sessions/${made.id}/`), url);
    for (const [time] of (await answer).candles) assert.ok(time < before, "nothing after the replay time");
  }
  page.stopRecording();
  await press("Price data", ".right");
  await says("Done.");
  assert.match(await text(), /3 years Already here/);
});

test("mistakes are explained", async () => {
  const send = (body) => fetch(`${app.url}/api/history`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const body of [{}, { from: "yesterday" }, { from: "2999-01-01" }, { from: "2024-01-01", symbols: [] }, { from: "2024-01-01", symbols: ["GBP_USD"] }]) {
    const reply = await send(body);
    assert.equal(reply.status, 400);
    assert.match((await reply.json()).error, /from|symbol/i);
  }
  source.delay = 50;
  assert.equal((await send({ from: "2015-01-01" })).status, 200);
  assert.equal((await send({ from: "2015-01-01" })).status, 409);
  const [{ first }] = await symbols();
  source.delay = 10;
  // The stand-in has nothing on Sundays, so those between the prices that are there are asked for before the older days.
  await until("some days", async () => (await state()).share > 0.05, 30_000);
  await fetch(`${app.url}/api/history`, { method: "DELETE" });
  await until("the end", async () => (await state()).result === "stopped");
  assert.ok((await symbols())[0].first < first, "the older days that were finished are here");
  await noGaps();
  assert.deepEqual(page.errors, []);
});
