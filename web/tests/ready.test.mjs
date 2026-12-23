// The ready-made program, as someone has it who downloaded only that: no other files, a folder of their own, and a
// stand-in for the source. Runs on Linux and on Windows. `CHRONEX_APP` is the program, else the one from `make ready`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { until } from "./browser.mjs";
import { ONE_MINUTE } from "./minute.mjs";

const WINDOWS = process.platform === "win32";
const built = process.env.CHRONEX_APP ?? join(import.meta.dirname, "../../target/ready/release/chronex");
const folder = mkdtempSync(join(tmpdir(), "chronex-ready-"));
const downloaded = join(folder, WINDOWS ? "chronex.exe" : "chronex");
const home = join(folder, "home with a space");
const own = join(home, "chronex");
const opened = join(folder, "opened");
const browser = join(folder, WINDOWS ? "browser.cmd" : "browser");
const running = new Set();
let source, port, asked = 0;

const url = () => `http://127.0.0.1:${port}`;
const get = async (path) => (await fetch(url() + path)).json();
const openings = () => (existsSync(opened) ? readFileSync(opened, "utf8").trim().split(/\s+/) : []);

function run(program = downloaded, args) {
  args ??= ["--port", port, "--browser", browser, "--source", `http://127.0.0.1:${source.address().port}`, "--retry-wait", "0"];
  // Started from another folder than its own, as an icon does.
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: join(home, "config"), LOCALAPPDATA: home };
  const child = spawn(program, args, { cwd: tmpdir(), env, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (child.output += text));
  child.ended = new Promise((done) => child.on("close", done));
  running.add(child);
  return child;
}
async function start(program) {
  const before = openings().length;
  const child = run(program);
  await until("the browser to open", () => openings().length > before, 30_000).catch((e) => {
    throw new Error(`${e.message}. It said: ${child.output}`);
  });
  assert.equal(openings().at(-1), url());
  return child;
}
async function stop(child) {
  child.kill();
  await child.ended;
}

before(async () => {
  copyFileSync(built, downloaded);
  mkdirSync(home);
  writeFileSync(browser, WINDOWS ? `@echo %1>> "${opened}"\r\n` : `#!/bin/sh\necho "$1" >> '${opened}'\n`);
  chmodSync(browser, 0o755);
  source = httpServer((_, reply) => (asked++, reply.end(ONE_MINUTE)));
  await new Promise((done) => source.listen(0, "127.0.0.1", done));
  port = await new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
});
after(async () => {
  for (const child of running) await stop(child);
  source?.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("the first start opens the page that is inside the program, and downloads nothing by itself", async () => {
  const app = await start();
  const page = await fetch(url());
  assert.match(page.headers.get("content-type"), /^text\/html/);
  const files = [...(await page.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(files.length >= 2);
  for (const file of files) {
    const reply = await fetch(url() + file);
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get("content-type"), file.endsWith(".css") ? /^text\/css/ : /^text\/javascript/);
    assert.ok((await reply.text()).length > 1000);
  }
  assert.equal((await fetch(`${url()}/nothing`)).status, 404);
  assert.deepEqual(await get("/api/symbols"), []);
  assert.equal(asked, 0);
  assert.ok(existsSync(join(own, "app.db")), "the saved work is in the user's own folder");

  // A second start only opens the first one.
  const again = await start();
  assert.equal(await again.ended, 0, again.output);
  assert.match(again.output, /already running/);
  assert.deepEqual(await get("/api/symbols"), []);
  await stop(app);
});

test("fetched prices and saved work are there after a restart, and the newest prices come once a day", async () => {
  let app = await start();
  const post = async (path, body) => {
    const reply = await fetch(url() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(reply.status, 200, await reply.clone().text());
    return reply.json();
  };
  const from = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
  await post("/api/history", { from, symbols: ["EUR_USD"] });
  await until("the prices", async () => (await get("/api/history")).result === "done", 20_000);
  const [symbol] = await get("/api/symbols");
  const { id } = await post("/api/sessions", { name: "Kept", symbol: "EUR_USD", start: symbol.first + 7 * 86_400 });
  await stop(app);

  // The first start with prices. There are no new ones.
  app = await start();
  await until("the daily download", () => existsSync(join(own, ".downloaded")), 20_000);
  const symbols = await get("/api/symbols");
  assert.deepEqual(symbols.map((s) => s.symbol), ["EUR_USD"], "the other pair wasn't wanted");
  assert.equal((await get(`/api/sessions/${id}`)).name, "Kept");
  await stop(app);

  // An old file: the days after it are asked for, and appear without a restart.
  const file = join(own, "history/EUR_USD_M1.csv.gz");
  const lines = gunzipSync(readFileSync(file)).toString().trim().split("\n");
  writeFileSync(file, gzipSync(`${lines.slice(0, -3).join("\n")}\n`));
  writeFileSync(join(own, ".downloaded"), "2020-01-01");
  let before = asked;
  app = await start();
  await until("the missing days", async () => (await get("/api/symbols"))[0].last === symbol.last, 20_000);
  assert.ok(asked > before);
  await until("the end", async () => !(await get("/api/history")).running);
  await stop(app);

  before = asked;
  app = await start();
  assert.equal((await get("/api/history")).running, false);
  assert.equal(asked, before, "nothing more that day");
  await stop(app);
});

test("a port that another program has is a message, not a crash", async () => {
  const other = httpServer((_, reply) => reply.end("[]"));
  await new Promise((done) => other.listen(port, "127.0.0.1", done));
  const app = run();
  assert.equal(await app.ended, 1);
  assert.match(app.output, new RegExp(`can't use port ${port}`));
  await new Promise((done) => (other.close(done), other.closeAllConnections()));
});

test("the icon starts a copy, so the download can be deleted", { skip: WINDOWS && "only on Linux" }, async () => {
  const install = run(downloaded, ["install"]);
  assert.equal(await install.ended, 0, install.output);
  const entry = readFileSync(join(home, "applications/chronex.desktop"), "utf8");
  assert.equal(readFileSync(join(home, "Desktop/chronex.desktop"), "utf8"), entry);
  const program = entry.match(/^Exec="(.+)"$/m)[1];
  assert.equal(program, join(own, "chronex"));
  assert.ok(existsSync(entry.match(/^Icon=(.+)$/m)[1]));

  const app = await start(program);
  assert.equal((await get("/api/symbols")).length, 1, "with the prices from before");
  // A newer version is installed over one that runs.
  assert.equal(await run(downloaded, ["install"]).ended, 0);
  rmSync(downloaded);
  await stop(app);
  await stop(await start(program));
});
