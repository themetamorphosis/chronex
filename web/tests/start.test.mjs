// Starting the app with `chronex.sh`, which downloads nothing by itself, and the daily copy. Only on folders made for this test.
// Run with `make verify`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { connect, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { until } from "./browser.mjs";
import { ONE_MINUTE } from "./minute.mjs";

const ROOT = join(import.meta.dirname, "../..");
const DAY = 86_400_000;

const folder = mkdtempSync(join(tmpdir(), "chronex-start-"));
const opened = join(folder, "opened");
const browser = join(folder, "browser");
const asked = [];
const started = [];
let source, port;

/** Ten days ago at noon UTC, moved off the weekend. */
const lastDay = () => {
  let day = Math.floor(Date.now() / DAY) - 10;
  while ([0, 6].includes(new Date(day * DAY).getUTCDay())) day -= 1;
  return day;
};
const lastMinute = (data, symbol) => Number(gunzipSync(readFileSync(join(data, `history/${symbol}_M1.csv.gz`))).toString().trim().split("\n").at(-1).split(",")[0]);

/** A data folder with prices of two minutes some days ago: at 12:00 and at 14:00. */
function newData(name) {
  const data = join(folder, name);
  mkdirSync(join(data, "history"), { recursive: true });
  const time = lastDay() * 86_400 + 12 * 3600;
  for (const symbol of ["EUR_USD", "XAU_USD"]) {
    // Each symbol with its own number of decimals.
    const price = Array(4).fill(symbol === "EUR_USD" ? "1.10000" : "1100.000").join(",");
    writeFileSync(join(data, `history/${symbol}_M1.csv.gz`), gzipSync(`time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume\n${time},${price},${price},1\n${time + 7200},${price},${price},1\n`));
  }
  return data;
}

const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

const url = () => `http://127.0.0.1:${port}`;
const answers = () => fetch(`${url()}/api/symbols`).then((r) => r.ok, () => false);
const openings = () => (existsSync(opened) ? readFileSync(opened, "utf8").trim().split("\n") : []);

/** Runs the script in a group of its own, as a terminal window does. */
function run(data, more = {}) {
  const env = { ...process.env, CHRONEX_DATA: data, CHRONEX_PORT: port, CHRONEX_SOURCE: `http://127.0.0.1:${source.address().port}`, CHRONEX_BROWSER: browser, ...more };
  const program = spawn(join(ROOT, "chronex.sh"), { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  program.output = "";
  for (const stream of [program.stdout, program.stderr]) stream.on("data", (text) => (program.output += text));
  program.ended = new Promise((done) => program.on("close", done));
  started.push(program);
  return program;
}
async function start(data, more) {
  const before = openings().length;
  const program = run(data, more);
  await until("the app", async () => openings().length > before && (await answers()), 30_000).catch((e) => {
    throw new Error(`${e.message}. It said: ${program.output}`);
  });
  return program;
}
/** `SIGHUP` is what closing the window sends, `SIGINT` is Ctrl+C. */
async function stop(program, signal = "SIGHUP") {
  process.kill(-program.pid, signal);
  await program.ended;
  await until("a stopped app", async () => !(await answers()));
}

before(async () => {
  writeFileSync(browser, `#!/bin/sh\necho "$1" >> '${opened}'\n`);
  chmodSync(browser, 0o755);
  source = httpServer((request, reply) => {
    asked.push(request.url);
    reply.end(ONE_MINUTE);
  });
  await new Promise((done) => source.listen(0, "127.0.0.1", done));
  port = await freePort();
});
after(() => {
  for (const program of started) if (program.exitCode === null && program.signalCode === null) process.kill(-program.pid, "SIGKILL");
  source?.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("one start starts the app and opens it, and downloads nothing", async () => {
  const data = newData("first");
  const end = lastMinute(data, "EUR_USD");
  let app = await start(data);
  assert.equal(openings().at(-1), url());
  assert.equal(lastMinute(data, "EUR_USD"), end);
  const [symbol] = await (await fetch(`${url()}/api/symbols`)).json();
  assert.equal(symbol.last, lastMinute(data, "EUR_USD"));

  // A second click while it runs only opens it.
  const again = run(data);
  assert.equal(await again.ended, 0, again.output);
  // The script doesn't wait for the browser.
  await until("the second opening", async () => openings().length === 2);
  assert.ok(await answers());
  await stop(app);

  app = await start(data);
  assert.deepEqual(asked, [], "the source is never asked");
  await stop(app, "SIGINT");
});

test("without a connection the app starts all the same", async () => {
  const data = newData("offline");
  const app = await start(data, { CHRONEX_SOURCE: "http://127.0.0.1:9" });
  assert.equal((await (await fetch(`${url()}/api/symbols`)).json()).length, 2);
  assert.doesNotMatch(app.output, /download/i);
  await stop(app);
});

test("without any prices the app starts at once and asks how much to fetch", async () => {
  const requests = asked.length;
  const data = join(folder, "nothing");
  mkdirSync(data);
  const app = await start(data);
  assert.deepEqual(await (await fetch(`${url()}/api/symbols`)).json(), []);
  assert.equal(asked.length, requests, "nothing is downloaded before the choice");
  assert.equal(await run(data).ended, 0, "a second click only opens it");
  await stop(app);
});

test("one pair alone is enough", async () => {
  const data = newData("one");
  rmSync(join(data, "history/XAU_USD_M1.csv.gz"));
  const end = lastMinute(data, "EUR_USD");
  const app = await start(data);
  assert.equal(lastMinute(data, "EUR_USD"), end);
  assert.deepEqual((await (await fetch(`${url()}/api/symbols`)).json()).map((s) => s.symbol), ["EUR_USD"]);
  await stop(app);
});

test("a copy of the day restores into another folder, and its session opens", async () => {
  const data = newData("work");
  let app = await start(data);
  const made = await (
    await fetch(`${url()}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Kept", symbol: "EUR_USD", start: lastDay() * 86_400 + 13 * 3600 }),
    })
  ).json();
  await stop(app);

  // As on the next day: there is no copy of that day yet.
  const backups = join(data, "backups");
  const [first] = readdirSync(backups);
  renameSync(join(backups, first), join(backups, "app-2000-01-01.db"));
  app = await start(data);
  await stop(app);
  const newest = readdirSync(backups).sort().at(-1);
  assert.match(newest, /^app-\d{4}-\d\d-\d\d\.db$/);

  const restored = newData("restored");
  copyFileSync(join(backups, newest), join(restored, "app.db"));
  app = await start(restored);
  assert.equal((await (await fetch(`${url()}/api/sessions/${made.id}`)).json()).name, "Kept");
  const reply = await fetch(`${url()}/api/sessions/${made.id}/candles?tf=1m`);
  assert.equal(reply.status, 200);
  assert.ok((await reply.json()).candles.length > 0);
  await stop(app);
});

test("other computers can't reach the app", async (t) => {
  const addresses = Object.values(networkInterfaces()).flat().filter((a) => !a.internal && a.family === "IPv4");
  if (!addresses.length) {
    console.log("NOT CHECKED: reaching the app over the network (this computer has no network address)");
    return t.skip();
  }
  const app = await start(newData("network"));
  for (const { address } of addresses) {
    const reached = await new Promise((done) => {
      const socket = connect({ host: address, port, timeout: 2000 });
      const end = (answer) => (socket.destroy(), done(answer));
      socket.on("connect", () => end(true)).on("error", () => end(false)).on("timeout", () => end(false));
    });
    assert.ok(!reached, `it answers on ${address}`);
  }
  await stop(app);
});

test("it opens in a window of its own", async () => {
  const programs = join(folder, "programs");
  mkdirSync(programs);
  writeFileSync(join(programs, "brave-browser"), `#!/bin/sh\necho "$1" >> '${opened}'\n`);
  chmodSync(join(programs, "brave-browser"), 0o755);
  const app = await start(newData("window"), { CHRONEX_BROWSER: "", PATH: `${programs}:${process.env.PATH}` });
  assert.equal(openings().at(-1), `--app=${url()}`);
  await stop(app);
});

test("the desktop icon starts this script", async () => {
  const home = join(folder, "home");
  mkdirSync(home);
  const program = spawn(join(ROOT, "chronex.sh"), ["install"], { env: { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "share"), XDG_CONFIG_HOME: join(home, "config") }, stdio: "ignore" });
  assert.equal(await new Promise((done) => program.on("close", done)), 0);
  const entry = readFileSync(join(home, "share/applications/chronex.desktop"), "utf8");
  assert.ok(entry.includes(`Exec="${join(ROOT, "chronex.sh")}"`), entry);
  assert.ok(existsSync(join(ROOT, "chronex.svg")));
  assert.equal(readFileSync(join(home, "Desktop/chronex.desktop"), "utf8"), entry);
});
