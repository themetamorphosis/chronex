// The ready-made program, as someone has it who downloaded only that: no other files, a folder of their own, and a
// stand-in for the source. Runs on Linux, on Windows and on a Mac. `CHRONEX_APP` is the program, else the one from `make ready`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer as httpServer, request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { browse, until } from "./browser.mjs";
import { ONE_MINUTE } from "./minute.mjs";

const WINDOWS = process.platform === "win32";
const MAC = process.platform === "darwin";
const built = process.env.CHRONEX_APP ?? join(import.meta.dirname, "../../target/ready/release/chronex");
const folder = mkdtempSync(join(tmpdir(), "chronex-ready-"));
const downloaded = join(folder, WINDOWS ? "chronex.exe" : "chronex");
const home = join(folder, "home with a space");
const own = join(home, MAC ? "Library/Application Support/chronex" : "chronex");
const app = join(home, "Applications/chronex.app");
const launcher = join(app, "Contents/MacOS/chronex");
const opened = join(folder, "opened");
const browser = join(folder, WINDOWS ? "browser.cmd" : "browser");
const running = new Set();
let source, port, asked = 0, slow = 0;

const url = () => `http://127.0.0.1:${port}`;
const get = async (path) => (await fetch(url() + path)).json();
const openings = () => (existsSync(opened) ? readFileSync(opened, "utf8").trim().split(/\s+/) : []);

test("Windows shows the chronex logo for the program", { skip: !WINDOWS && "only the Windows program has an icon inside" }, () => {
  const icon = readFileSync(join(import.meta.dirname, "../../crates/server/chronex.ico"));
  const program = readFileSync(built);
  // The file's head says how many pictures it has, then 16 bytes for each: at 8 its length, at 12 where it is.
  for (let i = 0; i < icon.readUInt16LE(4); i++) {
    const [length, from] = [icon.readUInt32LE(6 + i * 16 + 8), icon.readUInt32LE(6 + i * 16 + 12)];
    assert.ok(program.includes(icon.subarray(from, from + length)), `picture ${i} is in the program`);
  }
});

function run(program = downloaded, args, stdin = "ignore") {
  args ??= ["--port", port, "--browser", browser, "--source", `http://127.0.0.1:${source.address().port}`, "--retry-wait", "0"];
  // Started from another folder than its own, as an icon does.
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: join(home, "config"), LOCALAPPDATA: home };
  const child = spawn(program, args, { cwd: tmpdir(), env, stdio: [stdin, "pipe", "pipe"] });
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
  // Every Mac has it.
  if (MAC) mkdirSync(join(home, "Desktop"));
  writeFileSync(browser, WINDOWS ? `@echo %1>> "${opened}"\r\n` : `#!/bin/sh\necho "$1" >> '${opened}'\n`);
  chmodSync(browser, 0o755);
  source = httpServer((_, reply) => (asked++, setTimeout(() => reply.end(ONE_MINUTE), slow)));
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

test("fetched prices and saved work are there after a restart, and nothing is downloaded by itself", async () => {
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

  // An old file: the days after it aren't asked for.
  const file = join(own, "history/EUR_USD_M1.csv.gz");
  const lines = gunzipSync(readFileSync(file)).toString().trim().split("\n");
  writeFileSync(file, gzipSync(`${lines.slice(0, -3).join("\n")}\n`));
  const before = asked;
  app = await start();
  const symbols = await get("/api/symbols");
  assert.deepEqual(symbols.map((s) => s.symbol), ["EUR_USD"], "the other pair wasn't wanted");
  assert.ok(symbols[0].last < symbol.last);
  assert.equal((await get(`/api/sessions/${id}`)).name, "Kept");
  // Long enough for a download to have begun.
  await new Promise((done) => setTimeout(done, 1500));
  assert.equal((await get("/api/history")).running, false);
  assert.equal(asked, before);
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

test("the icon starts a copy, so the download can be deleted", { skip: WINDOWS && "Windows needs no install" }, async () => {
  const install = run(downloaded, ["install"]);
  assert.equal(await install.ended, 0, install.output);
  const program = join(own, "chronex");
  if (MAC) {
    assert.equal(readFileSync(launcher, "utf8"), `#!/bin/sh\nexec /usr/bin/open -a Terminal '${program}'\n`);
    assert.equal(spawnSync("plutil", ["-lint", join(app, "Contents/Info.plist")]).status, 0);
    assert.ok(existsSync(join(app, "Contents/Resources/chronex.icns")));
    assert.equal(readlinkSync(join(home, "Desktop/chronex")), app);
  } else {
    const entry = readFileSync(join(home, "applications/chronex.desktop"), "utf8");
    assert.equal(readFileSync(join(home, "Desktop/chronex.desktop"), "utf8"), entry);
    assert.equal(entry.match(/^Exec="(.+)"$/m)[1], program);
    assert.ok(existsSync(entry.match(/^Icon=(.+)$/m)[1]));
  }

  const started = await start(program);
  assert.equal((await get("/api/symbols")).length, 1, "with the prices from before");
  // A newer version is installed over one that runs.
  assert.equal(await run(downloaded, ["install"]).ended, 0);
  rmSync(downloaded);
  await stop(started);
  await stop(await start(program));
});

const erase = (headers = {}, body = '{"everything":true}') =>
  fetch(`${url()}/api/uninstall`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

test("only the program with its own folder can be uninstalled, and only by the app itself", async () => {
  const other = join(folder, "someone's folder");
  mkdirSync(other);
  writeFileSync(join(other, "mine.txt"), "mine");
  copyFileSync(built, downloaded);
  for (const words of [["serve", "--port", port, "--data", other], ["--port", port, "--browser", browser, "--data", other]]) {
    const app = run(downloaded, words);
    await until("the server", () => fetch(`${url()}/api/symbols`).then((r) => r.ok, () => false), 20_000);
    assert.deepEqual(await get("/api/uninstall"), { folder: null });
    assert.equal((await erase()).status, 409);
    await stop(app);
    assert.ok(existsSync(join(other, "mine.txt")) && existsSync(join(other, "app.db")) && existsSync(downloaded));
  }

  const app = await start();
  assert.deepEqual(await get("/api/uninstall"), { folder: own });
  // What a page of another website could send without being asked first.
  assert.equal((await erase({ "content-type": "text/plain" })).status, 400);
  assert.equal((await erase({}, "{}")).status, 400);
  const status = await new Promise((done) =>
    request({ port, host: "127.0.0.1", path: "/api/uninstall", method: "POST", headers: { host: "example.com", "content-type": "application/json" } }, (reply) => {
      reply.resume();
      done(reply.statusCode);
    }).end('{"everything":true}'),
  );
  assert.equal(status, 403);
  assert.ok(existsSync(join(own, "app.db")) && existsSync(downloaded));
  await stop(app);
});

test("uninstalling in the app asks once, then nothing is left, also while prices are fetched", async () => {
  copyFileSync(built, downloaded);
  const icons = MAC ? [app, join(home, "Desktop/chronex")] : [join(home, "applications/chronex.desktop"), join(home, "Desktop/chronex.desktop")];
  if (!WINDOWS) {
    assert.equal(await run(downloaded, ["install"]).ended, 0);
    // This one starts the app from the code, so it isn't ours.
    if (!MAC) writeFileSync(icons[1], '[Desktop Entry]\nExec="/somewhere/chronex.sh"\n');
  }
  const started = await start();
  const { page, close } = await browse();
  try {
    await page.fresh(url(), { theme: "dark" });
    const press = (name, inside = ".settings") => page.run(`[...document.querySelectorAll("${inside} button")].find((b) => b.innerText === ${JSON.stringify(name)} || b.title.startsWith(${JSON.stringify(name)})).click()`);
    const says = (words) => until(words, () => page.run(`document.body.innerText.includes(${JSON.stringify(words)})`), 20_000);
    await until("the chart", () => page.run(`document.querySelector(".legend .title") !== null`), 20_000);
    await press("Price data", ".right");
    assert.ok(!(await page.text(".price-data")).includes("Uninstall"));
    await page.key("Escape");
    await press("Settings", ".far-right");
    await says("Uninstall chronex");
    await press("Uninstall chronex");
    await says("can't be undone");
    await says(own);
    await page.key("Escape");
    assert.deepEqual(await page.run(`["dialog", ".settings"].map((s) => document.querySelector(s) !== null)`), [false, true], "only the box closes");
    await press("Uninstall chronex");
    await press("Cancel");
    assert.equal(await page.run(`document.querySelector("dialog")`), null);
    assert.ok(existsSync(join(own, "app.db")) && existsSync(downloaded), "nothing yet");

    slow = 100;
    await fetch(`${url()}/api/history`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"from":"2015-01-01"}' });
    await until("the download", async () => (await get("/api/history")).stage === "fetching", 20_000);
    await press("Uninstall chronex");
    await press("Uninstall");
    await says("chronex is uninstalled");
    assert.equal(await page.run("localStorage.length"), 0);
    assert.equal(await started.ended, 0, started.output);
    assert.ok(!existsSync(own), "prices and saved work");
    // On Windows a moment after it has ended.
    await until("the program to be deleted", () => !existsSync(downloaded), 20_000);
    // Before there are any prices, there are no Settings.
    copyFileSync(built, downloaded);
    if (MAC) {
      assert.deepEqual(icons.map((icon) => existsSync(icon)), [false, false]);
      // An app that starts another copy isn't ours.
      mkdirSync(join(app, "Contents/MacOS"), { recursive: true });
      writeFileSync(launcher, "#!/bin/sh\nexec /somewhere/chronex\n");
    }
    const empty = await start();
    await page.fresh(url());
    await says("Uninstall chronex");
    await press("Uninstall chronex", ".price-data");
    await press("Uninstall", ".price-data");
    await says("chronex is uninstalled");
    assert.equal(await empty.ended, 0, empty.output);
    await until("the program to be deleted", () => !existsSync(downloaded), 20_000);
    assert.ok(!existsSync(own));
    if (MAC) assert.ok(existsSync(launcher));
    else if (!WINDOWS) assert.deepEqual(icons.map((icon) => existsSync(icon)), [false, true]);
    assert.deepEqual(page.errors, []);
  } finally {
    slow = 0;
    await close();
  }
});

test("the Windows update helper replaces a running copy after it closes and starts the replacement", { skip: !WINDOWS }, async () => {
  const staged = join(folder, ".chronex-update-test.exe");
  copyFileSync(built, downloaded);
  appendFileSync(downloaded, "previous build");
  copyFileSync(built, staged);
  const previous = await start();
  const { version } = await get("/api/version");
  const helper = run(staged, ["--finish-update", downloaded, "--resume-after-update", ...previous.spawnargs.slice(1)], "pipe");
  helper.stdin.end("1");
  assert.ok(statSync(downloaded).size > statSync(built).size);

  try {
    await stop(previous);
    await until("the replacement executable", () => statSync(downloaded).size === statSync(built).size, 15_000);
    await until("the restarted app", async () => (await get("/api/version").catch(() => null))?.version === version, 20_000);
    assert.ok(readFileSync(downloaded).equals(readFileSync(built)));
    await until("the update helper to clean up", () => !existsSync(staged), 20_000);
  } finally {
    const reply = await fetch(`${url()}/api/uninstall`, {
      method: "POST", headers: { "content-type": "application/json" }, body: '{"everything":true}',
    }).catch(() => null);
    if (reply?.ok) await helper.ended;
  }
});
