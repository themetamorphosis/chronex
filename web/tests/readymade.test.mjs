// The ready-made price files in the first window: choosing years, a dropped line, stopping, damage, the chart, and later
// only the newer files. GitHub and Dukascopy are stand-ins. Run with `make verify`.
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
const yearOf = (time) => new Date(time * 1000).getUTCFullYear();
const HEADER = "time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume";
/** What `upload.sh` uploads: a file for each year and the list. Weekdays from 1200 days ago, each from 00:00 to 03:59. */
function upload(to) {
  const years = new Map();
  for (let day = today - 1200 * DAY; day <= today - to * DAY; day += DAY) {
    if ([0, 6].includes(new Date(day * 1000).getUTCDay())) continue;
    const times = years.get(yearOf(day)) ?? [];
    for (let m = 0; m < 240; m++) times.push(day + m * 60);
    years.set(yearOf(day), times);
  }
  const files = {};
  let list = "";
  for (const [year, times] of years) {
    const text = [HEADER, ...times.map((time) => `${time},1.10000,1.10009,1.09992,1.10003,1.10005,1.10015,1.09998,1.10008,1000`)].join("\n") + "\n";
    files[`EUR_USD_${year}.csv.gz`] = gzipSync(text, { level: 0 });
    list += `${year} ${files[`EUR_USD_${year}.csv.gz`].length} ${times.length} ${times[0]} ${times.at(-1)}\n`;
  }
  files["EUR_USD_years.txt"] = Buffer.from(list);
  return files;
}
const LIST = "EUR_USD_years.txt";
const good = upload(10);
/** The first years, oldest first. */
const NAMES = Object.keys(good).filter((name) => name !== LIST);
/** How GitHub behaves now. `dropAt` is used once, by a year's file. */
const github = { files: good, status: 0, dropAt: 0, slow: false, asked: [] };
const askedFor = () => [...new Set(github.asked.map(([name]) => name))].filter((name) => name !== LIST);
let server, app, page, dukascopy = 0;

before(async () => {
  server = createServer((request, reply) => {
    if (!request.url.startsWith("/ready/")) return dukascopy++, reply.end(ONE_MINUTE);
    const name = request.url.slice("/ready/".length);
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range)[1]);
    github.asked.push([name, from]);
    const file = github.files[name];
    if (github.status || !file) return reply.writeHead(github.status || 404).end();
    reply.writeHead(206, { "content-range": `bytes ${from}-${file.length - 1}/${file.length}`, "content-length": file.length - from });
    if (github.dropAt && name !== LIST) {
      const until = github.dropAt;
      github.dropAt = 0;
      return reply.write(file.subarray(from, until), () => setTimeout(() => reply.destroy(), 200));
    }
    if (!github.slow || name === LIST) return reply.end(file.subarray(from));
    let at = from;
    const timer = setInterval(() => (reply.write(file.subarray(at, (at += 40_000))), at >= file.length && (clearInterval(timer), reply.end())), 50);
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
const file = (name) => readFileSync(join(history, name));
const NAME = "EUR_USD_M1.csv.gz";
const times = () => gunzipSync(file(NAME)).toString().trim().split("\n").slice(1).map((line) => Number(line.split(",")[0]));
/** What the price file must have, from that time on. */
const uploaded = (files, from) =>
  Object.keys(files).filter((name) => name !== LIST).flatMap((name) => gunzipSync(files[name]).toString().trim().split("\n").slice(1)).map((line) => Number(line.split(",")[0])).filter((time) => time >= from);
/** The day that a choice of so many years begins with. */
const ago = (years) => {
  const day = new Date();
  day.setUTCFullYear(day.getUTCFullYear() - years);
  return Math.floor(day / 1000 / DAY) * DAY;
};
const choices = () => page.run(`[...document.querySelectorAll(".amounts button")].map((b) => b.firstChild.innerText)`);

test("the first window begins without a choice, and each source has its own years", async () => {
  await says("Get prices to start");
  assert.match(await text(), /Dukascopy Ready-made file/);
  assert.deepEqual(await choices(), []);
  assert.doesNotMatch(await text(), /Fetch|Download|XAUUSD/);
  assert.equal(await page.run(`document.querySelectorAll('.sources [aria-pressed="true"]').length`), 0);
  await press("Dukascopy");
  await says("XAUUSD");
  assert.deepEqual(await choices(), ["1 year", "3 years", "5 years", "10 years", "Everything since May 2003"]);
  await press("Ready-made file");
  await says("newest upload");
  assert.deepEqual(await choices(), ["1 year", "2 years", "5 years", "10 years", "Everything since May 2003"]);
  assert.doesNotMatch(await text(), /XAUUSD/);
});

test("a missing file, a refusal and damage are problems, and nothing is kept", async () => {
  github.status = 404;
  await press("Download");
  await says("GitHub answered 404.");
  assert.equal(github.asked.length, 1, "asking again wouldn't help");
  github.status = 503;
  await press("Download");
  await says("GitHub answered 503.");
  assert.equal(github.asked.length, 7);
  github.status = 0;
  const newest = NAMES.at(-1);
  github.files = { ...good, [newest]: Buffer.from(good[newest]).fill(0, 100_000, 101_000) };
  await press("Download");
  await says(`The file of ${newest.match(/\d{4}/)[0]} is damaged.`, 20_000);
  assert.match(await text(), /It didn't finish/);
  // While someone uploads, a file can be newer than the list.
  github.files = { ...good, [newest]: Buffer.concat([good[newest], Buffer.from("more")]) };
  await press("Download");
  await says("A newer file is just being uploaded.");
  await nothingKept();
  github.files = good;
});

test("stopping keeps nothing and doesn't look like success", async () => {
  github.slow = true;
  await press("Download");
  await until("some of it", async () => (await state()).share > 0.02);
  assert.equal((await send({ ready: true, from: "2020-01-01" })).status, 409);
  // The choice is still there after a reload.
  await page.fresh(app.url);
  await says("newest upload");
  await press("Stop");
  await says("Stopped. Press Download to start again.");
  assert.doesNotMatch(await text(), /Done/);
  await nothingKept();
  github.slow = false;
});

test("one year gets only the files it needs, goes on after a dropped line, and opens the chart", async () => {
  github.asked = [];
  github.dropAt = 300_000;
  await press("1 year");
  await press("Download");
  await until("the chart", () => page.run(`document.querySelector(".legend .title") !== null`), 30_000);
  assert.equal(await page.run(`document.querySelector("${WINDOW}")`), null);
  assert.deepEqual(askedFor(), NAMES.filter((name) => Number(name.match(/\d{4}/)[0]) >= yearOf(ago(1))));
  const [, dropped, again] = github.asked;
  assert.equal(dropped[0], again[0]);
  assert.ok(again[1] > 0 && again[1] <= 300_000, `went on from ${again[1]}`);
  await until("the end", async () => (await state()).result === "done", 30_000);
  assert.deepEqual((await symbols()).map((s) => s.symbol), ["EUR_USD"]);
  assert.deepEqual(times(), uploaded(good, ago(1)));
  assert.equal(dukascopy, 0);
  assert.deepEqual(readdirSync(history).filter((name) => name.endsWith(".ready")), []);
});

test("the same again gets nothing but the list", async () => {
  const { updates } = await state();
  github.asked = [];
  await press("Price data", ".right");
  await says("1 year Already here");
  await press("1 year");
  await press("Download");
  await until("the list", () => github.asked.length === 1);
  await until("the end", async () => !(await state()).running);
  await says("Done. You have the newest upload.");
  assert.deepEqual(github.asked, [[LIST, 0]]);
  assert.equal((await state()).updates, updates);
});

test("a newer upload costs only the newest file", async () => {
  const before = file(NAME);
  const newer = upload(3);
  github.files = newer;
  github.asked = [];
  await press("Download");
  await until("the new days", async () => (await symbols())[0].last > today - 8 * DAY, 20_000);
  const changed = Object.keys(newer).filter((name) => name !== LIST && !good[name]?.equals(newer[name]));
  assert.deepEqual(askedFor(), changed);
  assert.deepEqual(times(), uploaded(newer, ago(1)));
  assert.ok(file("EUR_USD_M1.previous.csv.gz").equals(before), "the file from before is kept");
  await says("Done. You have the newest upload.");
});

test("more years are added in front, and a failure leaves the prices as they were", async () => {
  const before = file(NAME);
  const { files } = github;
  github.files = { ...files, [NAMES[0]]: Buffer.from(files[NAMES[0]]).fill(0, 100_000, 101_000) };
  await press("Everything");
  await press("Download");
  await says("is damaged.", 20_000);
  assert.ok(file(NAME).equals(before));
  github.files = files;
  await press("Download");
  await until("all of it", async () => (await symbols())[0].first === uploaded(files, 0)[0], 30_000);
  assert.deepEqual(times(), uploaded(files, 0));
  assert.equal(dukascopy, 0);
  assert.equal((await send({ ready: true })).status, 400);
  assert.deepEqual(page.errors, []);
});

test("explicit refresh applies corrected prices within an already covered year", async () => {
  const name = NAMES[1];
  const before = times();
  const corrected = gunzipSync(github.files[name]).toString().replace("1.10009", "1.10019");
  github.files[name] = gzipSync(corrected, { level: 0 });
  github.asked = [];
  await says("Re-download selected years");
  await page.run('document.querySelector(".price-data input[type=checkbox]").click()');
  await press("Everything");
  await press("Download");
  await until("year requested", () => askedFor().includes(name), 20_000);
  await until("refresh finished", async () => !(await state()).running, 30_000);
  assert.ok(gunzipSync(file(NAME)).toString().includes("1.10019"));
  assert.deepEqual(times(), before);
});
