// The ready-made price file in the first window: a dropped line, stopping, damage, the chart, and later a newer
// file. GitHub and Dukascopy are stand-ins. Run with `make verify`.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { start, until } from "./browser.mjs";
import { ONE_MINUTE } from "./minute.mjs";

const DAY = 86400;
const history = mkdtempSync(join(tmpdir(), "chronex-readymade-"));
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
/** Weekdays from about a year ago until ten days ago, each from 00:00 to 15:59. */
function makeFile(from = 360, to = 10) {
  const lines = ["time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume"];
  for (let day = today - from * DAY; day <= today - to * DAY; day += DAY) {
    if ([0, 6].includes(new Date(day * 1000).getUTCDay())) continue;
    for (let m = 0; m < 960; m++) lines.push(`${day + m * 60},1.10000,1.10009,1.09992,1.10003,1.10005,1.10015,1.09998,1.10008,1000`);
  }
  return gzipSync(lines.join("\n") + "\n", { level: 0 });
}
const good = makeFile();
/** How GitHub behaves now. `dropAt` is used once. */
const github = { file: good, status: 0, dropAt: 0, slow: false, ranges: [] };
let server, app, page, dukascopy = 0;

before(async () => {
  server = createServer((request, reply) => {
    if (request.url !== "/ready") return dukascopy++, reply.end(ONE_MINUTE);
    github.ranges.push(request.headers.range);
    if (github.status) return reply.writeHead(github.status).end();
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range)[1]);
    const { file } = github;
    reply.writeHead(206, { "content-range": `bytes ${from}-${file.length - 1}/${file.length}`, "content-length": file.length - from });
    if (github.dropAt) {
      const until = github.dropAt;
      github.dropAt = 0;
      return reply.write(file.subarray(from, until), () => setTimeout(() => reply.destroy(), 200));
    }
    if (!github.slow) return reply.end(file.subarray(from));
    let at = from;
    const timer = setInterval(() => (reply.write(file.subarray(at, (at += 100_000))), at >= file.length && (clearInterval(timer), reply.end())), 50);
    reply.on("close", () => clearInterval(timer));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`;
  app = await start(history, ["--source", url, "--ready", `${url}/ready`, "--retry-wait", "0.02"]);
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
const send = (body) => fetch(`${app.url}/api/history`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const nothingKept = async () => {
  assert.deepEqual(await symbols(), []);
  assert.deepEqual(readdirSync(history).filter((name) => name.includes("csv.gz")), []);
};

test("the first window offers both, and only Dukascopy has years and pairs", async () => {
  await says("Get prices to start");
  assert.match(await text(), /Dukascopy[\s\S]*Ready-made file[\s\S]*3 years/);
  await press("Ready-made file");
  await says("161 MB");
  assert.doesNotMatch(await text(), /3 years|XAUUSD/);
  await press("Dukascopy");
  await says("3 years");
  await press("Ready-made file");
});

test("a missing file, a refusal and a damaged one are problems, and nothing is kept", async () => {
  github.status = 404;
  await press("Download");
  await says("GitHub answered 404.");
  assert.equal(github.ranges.length, 1, "asking again wouldn't help");
  github.status = 503;
  await press("Download");
  await says("GitHub answered 503.");
  assert.equal(github.ranges.length, 7);
  github.status = 0;
  github.file = Buffer.from(good);
  github.file.fill(0, good.length / 2, good.length / 2 + 1000);
  await press("Download");
  await says("The file is damaged.", 20_000);
  assert.match(await text(), /It didn't finish/);
  await nothingKept();
  github.file = good;
});

test("stopping keeps nothing and doesn't look like success", async () => {
  github.slow = true;
  await press("Download");
  await until("some of it", async () => (await state()).share > 0.02);
  assert.equal((await send({ ready: true })).status, 409);
  // The choice is still there after a reload.
  await page.fresh(app.url);
  await says("161 MB");
  await press("Stop");
  await says("Stopped. Press Download to start again.");
  assert.doesNotMatch(await text(), /Done/);
  await nothingKept();
  github.slow = false;
});

test("a dropped line goes on from there, and the chart opens without asking Dukascopy", async () => {
  github.ranges = [];
  github.dropAt = 3_000_000;
  await press("Download");
  await until("the chart", () => page.run(`document.querySelector(".legend .title") !== null`), 30_000);
  assert.equal(await page.run(`document.querySelector("${WINDOW}")`), null);
  assert.equal(github.ranges.length, 2);
  const [first, second] = github.ranges.map((range) => Number(range.match(/\d+/)[0]));
  assert.equal(first, 0);
  assert.ok(second > 0 && second <= 3_000_000, `went on from ${second}`);
  await until("the end", async () => (await state()).result === "done", 30_000);
  const list = await symbols();
  assert.deepEqual(list.map((s) => s.symbol), ["EUR_USD"]);
  assert.ok(list[0].first <= today - 357 * DAY && list[0].first >= today - 360 * DAY, "all of the file");
  assert.ok(list[0].last < today - 9 * DAY, "and nothing else");
  assert.equal(dukascopy, 0);
  assert.deepEqual(readdirSync(history).filter((name) => name.endsWith(".ready")), []);
});

const file = (name) => readFileSync(join(history, name));
const NAME = "EUR_USD_M1.csv.gz";

test("the same file again changes nothing", async () => {
  const { updates } = await state();
  await press("Price data", ".right");
  await press("Ready-made file");
  await press("Download");
  await until("the end", async () => { const s = await state(); return !s.running && github.ranges.length === 3; }, 20_000);
  await says("Done. You have all prices of the file.");
  assert.equal((await state()).updates, updates);
  assert.ok(file(NAME).equals(good));
});

test("a newer upload brings its days to the open chart, and older days that only this copy has stay", async () => {
  const [{ first, last }] = await symbols();
  github.file = makeFile(200, 3);
  await press("Download");
  await until("the new days", async () => (await symbols())[0].last > last, 20_000);
  const [now] = await symbols();
  assert.equal(now.first, first);
  assert.ok(now.last > today - 6 * DAY && now.last < today - 2 * DAY);
  assert.ok(file("EUR_USD_M1.previous.csv.gz").equals(good), "the file from before is kept");
  const times = gunzipSync(file(NAME)).toString().trim().split("\n").slice(1).map((line) => Number(line.split(",")[0]));
  assert.ok(times.every((time, i) => !i || time > times[i - 1]), "in order, none twice");
  const whole = gunzipSync(makeFile(360, 3)).toString().trim().split("\n").length - 1;
  assert.equal(times.length, whole, "none missing");
  assert.equal(dukascopy, 0);
});

test("a failed update leaves the prices as they were", async () => {
  await until("the end", async () => !(await state()).running);
  const before = file(NAME);
  github.file = Buffer.from(good).fill(0, 5_000_000, 5_001_000);
  await press("Download");
  await says("The file is damaged.", 20_000);
  assert.ok(file(NAME).equals(before));
  assert.deepEqual(readdirSync(history).filter((name) => name.endsWith(".ready")), []);
  assert.deepEqual(page.errors, []);
});
