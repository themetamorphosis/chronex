// Runs the real server and a real browser without a window, for the tests.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { inflateSync } from "node:zlib";

const ROOT = join(import.meta.dirname, "../..");
// The ready-made program can be tested instead of the one built here.
const APP = process.env.CHRONEX_APP ?? join(ROOT, "target/release/chronex");
const BROWSERS = ["brave-browser", "google-chrome", "chromium", "chromium-browser"];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Tries until the answer is truthy. */
export async function until(what, ask, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const answer = await ask();
    if (answer) return answer;
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000}s for ${what}`);
    await sleep(50);
  }
}

function findBrowser() {
  if (process.env.BROWSER_BIN) return process.env.BROWSER_BIN;
  const found = process.env.PATH.split(delimiter).flatMap((dir) => BROWSERS.map((name) => join(dir, name))).find(existsSync);
  if (!found) throw new Error(`No browser found. Install one of ${BROWSERS.join(", ")} or set BROWSER_BIN.`);
  return found;
}

async function stop(program) {
  if (program.exitCode !== null || program.signalCode !== null) return;
  const ended = new Promise((done) => program.once("exit", done));
  program.kill();
  await Promise.race([ended, sleep(3000).then(() => program.kill("SIGKILL"))]);
}

/** With `history`, a folder with other prices than the real ones. `more` is for the server. */
export async function start(history = join(ROOT, "data/history"), more = []) {
  // The real prices, but sessions of its own: a test must never touch the saved ones.
  const data = mkdtempSync(join(tmpdir(), "chronex-data-"));
  symlinkSync(history, join(data, "history"), "junction");
  // It takes a free port itself and says which. A port looked up here could be another test's by the time it is used.
  const server = spawn(APP, ["serve", "--port", "0", "--data", data, ...more], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
  process.once("exit", () => server.kill());
  let said = "";
  server.stdout.setEncoding("utf8").on("data", (text) => (said += text));
  let stopping = false;
  server.once("exit", (code, signal) => stopping || console.error(`THE SERVER STOPPED BY ITSELF: ${signal ?? code}`));
  const stopServer = () => ((stopping = true), stop(server));
  let window;
  const close = async () => {
    await window?.close();
    await stopServer();
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  try {
    const url = await until("the server", () => {
      if (server.exitCode !== null) throw new Error("The server stopped while starting");
      return /Running at (\S+)\n/.exec(said)?.[1];
    }, 20000);
    window = await browse();
    return { url, page: window.page, stopServer, close };
  } catch (problem) {
    await close();
    throw problem;
  }
}

/** Only the browser, for a server that runs already. */
export async function browse() {
  const profile = mkdtempSync(join(tmpdir(), "chronex-test-"));
  const browser = spawn(
    findBrowser(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      // A new browser fetches its own updates after about 10 and 60 seconds, and holds up the page's requests meanwhile.
      "--disable-component-update",
      "--disable-background-networking",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  // Whatever ends the tests, nothing is left running.
  process.once("exit", () => browser.kill());
  let page;
  const close = async () => {
    // Brave starts through a script, so stopping that program alone would leave the browser itself running.
    if (page) {
      const ended = new Promise((done) => browser.once("exit", done));
      page.quit();
      await Promise.race([ended, sleep(5000)]);
    }
    await stop(browser);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };

  try {
    const portFile = join(profile, "DevToolsActivePort");
    const debugPort = await until("the browser", () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0], 20000);
    const tab = await until("a tab", async () =>
      (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === "page"),
    );
    page = await connect(tab.webSocketDebuggerUrl);
    return { page, close };
  } catch (problem) {
    await close();
    throw problem;
  }
}

async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((done, failed) => Object.assign(socket, { onopen: done, onerror: failed }));
  const waiting = new Map();
  const errors = [];
  let count = 0;
  let log;
  let order = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      const { done, failed } = waiting.get(id);
      waiting.delete(id);
      return error ? failed(new Error(error.message)) : done(result);
    }
    if (log && method === "Network.requestWillBeSent" && params.request.url.includes("/api/"))
      log.push({ id: params.requestId, url: params.request.url, sent: order++, body: params.request.postData });
    // A rapid interval switch cancels the previous fetch. Chromium sends
    // loadingFailed instead of loadingFinished, with no response body to read.
    const aborted = method === "Network.loadingFailed" && params.canceled && params.errorText === "net::ERR_ABORTED";
    if (log && (method === "Network.loadingFinished" || aborted)) {
      const entry = log.find((e) => e.id === params.requestId);
      if (entry) {
        entry.done = order++;
        entry.answer = aborted
          ? Promise.reject(new Error(`Canceled request: ${entry.url}`))
          : send("Network.getResponseBody", { requestId: entry.id }).then(({ body }) => JSON.parse(body));
        entry.answer.catch(() => {}); // Whoever reads it sees the problem.
      }
    }
    if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === "Runtime.consoleAPICalled" && params.type === "error") errors.push(JSON.stringify(params.args));
    // The app never asks for this file. Only the page without an icon in fresh() does.
    const ownIcon = params?.entry?.url?.endsWith("/favicon.ico");
    if (method === "Log.entryAdded" && params.entry.level === "error" && !ownIcon) errors.push(params.entry.text);
  };
  const send = (method, params = {}) =>
    new Promise((done, failed) => {
      waiting.set(++count, { done, failed });
      socket.send(JSON.stringify({ id: count, method, params }));
    });

  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const mouse = (type, x, y, more = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...more });
  /** Lets the page draw what the last action changed. */
  const settle = () => run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))");

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  return {
    errors,
    /** From now on every request to the server, in order, with its answer. */
    async record() {
      await send("Network.enable", { maxTotalBufferSize: 500_000_000, maxResourceBufferSize: 50_000_000 });
      return (log = []);
    },
    stopRecording: () => void (log = undefined),
    picture: async () => Buffer.from((await send("Page.captureScreenshot")).data, "base64"),
    run,
    /** Another size of the window, or how the computer is set, like `prefers-reduced-motion`. */
    size: (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }),
    prefer: (name, value) => send("Emulation.setEmulatedMedia", { features: [{ name, value }] }),
    allow: (...permissions) => send("Browser.grantPermissions", { permissions }),
    pdf: async () => Buffer.from((await send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true })).data, "base64"),
    quit: () => void send("Browser.close").catch(() => {}),
    open: (url) => send("Page.navigate", { url }),
    /** Opens the page as a new browser would, or with this in its memory. */
    async fresh(url, memory) {
      await send("Page.navigate", { url: `${url}/api/symbols` }); // Same storage, but nothing that writes to it.
      await until("the empty page", () => run(`location.pathname === "/api/symbols" && document.readyState === "complete"`));
      await run(`localStorage.clear(); ${memory ? `localStorage.setItem("chronex", ${JSON.stringify(JSON.stringify(memory))})` : ""}`);
      await send("Page.navigate", { url });
      await until("the page", () => run(`location.pathname === "/"`));
    },
    async reload() {
      await run("window.old = true");
      await send("Page.reload");
      await until("the reloaded page", () => run(`window.old === undefined && document.readyState === "complete"`).catch(() => false));
    },
    async key(key) {
      const code = { Enter: 13, Escape: 27, Delete: 46, Backspace: 8 }[key];
      const text = code === 13 ? "\r" : code ? undefined : key;
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, text, windowsVirtualKeyCode: code });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code });
      await settle();
    },
    async type(text) {
      for (const key of text) await send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
      await settle();
    },
    text: (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ")`),
    async move(x, y) {
      await mouse("mouseMoved", x, y);
      await settle();
    },
    async arrow(key) {
      const windowsVirtualKeyCode = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
      for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
      await settle();
    },
    async doubleClick(x, y) {
      await mouse("mouseMoved", x, y);
      for (const clickCount of [1, 2]) {
        await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount });
        await mouse("mouseReleased", x, y, { button: "left", clickCount });
      }
      await settle();
    },
    async middleClick(x, y, modifiers = 0) {
      await mouse("mouseMoved", x, y, { modifiers });
      await mouse("mousePressed", x, y, { button: "middle", buttons: 4, clickCount: 1, modifiers });
      await mouse("mouseReleased", x, y, { button: "middle", clickCount: 1, modifiers });
      await settle();
    },
    async click(x, y) {
      await mouse("mouseMoved", x, y);
      await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
      await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
      await settle();
    },
    async drag(from, to, y, step = 3) {
      await mouse("mouseMoved", from, y);
      await mouse("mousePressed", from, y, { button: "left", buttons: 1, clickCount: 1 });
      // Small steps, like a hand: the chart starts moving only after the first few pixels.
      for (let x = from; x !== to; ) {
        x += Math.sign(to - x) * Math.min(Math.abs(x - from) < 9 ? 3 : step, Math.abs(to - x));
        await mouse("mouseMoved", x, y, { button: "left", buttons: 1 });
      }
      await settle();
      await sleep(200); // Holding still before letting go, so the chart doesn't glide on.
      await mouse("mouseReleased", to, y, { button: "left", clickCount: 1 });
      await settle();
    },
    async wheel(x, y, deltaY, modifiers = 0) {
      await mouse("mouseWheel", x, y, { deltaX: 0, deltaY, modifiers });
      await sleep(400); // Until the zoom has come to rest.
      await settle();
    },
    /** The fingerprint of a picture of the chart with its axes, to see whether anything on it changed. */
    async chart() {
      await settle();
      const clip = { x: 56, y: 42, width: 1815, height: 999, scale: 1 };
      const { data } = await send("Page.captureScreenshot", { clip });
      return createHash("sha1").update(data).digest("hex");
    },
    /** A shortcut: the code of the key, with Alt (1) or Shift (8). */
    async shortcut(code, modifiers) {
      for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code, modifiers, key: code.at(-1), windowsVirtualKeyCode: code.charCodeAt(code.length - 1) });
      await settle();
    },
    /** Presses, moves up or down and lets go. `during` runs just before letting go. */
    async dragDown(x, from, to, during) {
      await mouse("mouseMoved", x, from);
      await mouse("mousePressed", x, from, { button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 10; i++) await mouse("mouseMoved", x, from + ((to - from) * i) / 10, { button: "left", buttons: 1 });
      await during?.();
      await mouse("mouseReleased", x, to, { button: "left", clickCount: 1 });
      await settle();
    },
    /** Presses, moves in a straight line and lets go, with Ctrl (2) or Shift (8) held. Few steps make it a fast one.
     * Like `drag` it holds still before letting go, so the chart doesn't glide on. A `flick` lets go at once. */
    async dragTo([x1, y1], [x2, y2], { steps = 10, modifiers = 0, button = "left", flick = false, during } = {}) {
      await mouse("mouseMoved", x1, y1, { modifiers });
      await mouse("mousePressed", x1, y1, { button, buttons: button === "right" ? 2 : 1, clickCount: 1, modifiers });
      for (let i = 1; i <= steps; i++) await mouse("mouseMoved", x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, { button, buttons: button === "right" ? 2 : 1, modifiers });
      await during?.();
      if (!flick) await sleep(200);
      await mouse("mouseReleased", x2, y2, { button, clickCount: 1, modifiers });
      await settle();
    },
    async rightClick(x, y) {
      await mouse("mousePressed", x, y, { button: "right", buttons: 2, clickCount: 1 });
      await mouse("mouseReleased", x, y, { button: "right", clickCount: 1 });
      await settle();
    },
    downloadTo: (folder) => send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder }),
    /** What is really on screen: at(x, y) gives "#rrggbb", count(color) how many pixels have it. */
    async pixels() {
      await settle();
      const { data } = await send("Page.captureScreenshot");
      const rgba = decode(Buffer.from(data, "base64"));
      const color = (i) => `#${rgba.toString("hex", i, i + 3)}`;
      return {
        at: (x, y) => color((y * 1920 + x) * 4),
        /** The borders of everything in this color inside an area. */
        find(wanted, { left, top, right, bottom }) {
          const color = parseInt(wanted.slice(1), 16);
          const box = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
          for (let y = top; y < bottom; y++)
            for (let x = left; x < right; x++) {
              if (rgba.readUIntBE((y * 1920 + x) * 4, 3) !== color) continue;
              box.left = Math.min(box.left, x);
              box.right = Math.max(box.right, x);
              box.top = Math.min(box.top, y);
              box.bottom = Math.max(box.bottom, y);
            }
          return box.right < 0 ? undefined : box;
        },
        count(wanted) {
          let n = 0;
          for (let i = 0; i < rgba.length; i += 4) if (color(i) === wanted) n++;
          return n;
        },
      };
    },
  };
}

/**
 * Unpacks a screenshot (PNG, 8 bits, no interlacing) to 4 bytes a pixel. Not done inside the page, because Brave
 * adds random noise to pixels that a page reads.
 */
function decode(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const size = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !size || png[28] !== 0) throw new Error("The screenshot has an unexpected format");
  const parts = [];
  for (let i = 8; i < png.length; i += png.readUInt32BE(i) + 12)
    if (png.toString("latin1", i + 4, i + 8) === "IDAT") parts.push(png.subarray(i + 8, i + 8 + png.readUInt32BE(i)));
  const packed = inflateSync(Buffer.concat(parts));
  const row = width * size;
  const bytes = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const at = y * row + x;
      const left = x >= size ? bytes[at - size] : 0;
      const up = y ? bytes[at - row] : 0;
      const corner = y && x >= size ? bytes[at - row - size] : 0;
      let guess = [0, left, up, (left + up) >> 1][filter];
      if (filter === 4) {
        const [a, b, c] = [up - corner, left - corner, left + up - 2 * corner].map(Math.abs);
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      bytes[at] = packed[y * (row + 1) + 1 + x] + guess;
    }
  }
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) bytes.copy(rgba, i * 4, i * size, i * size + 3);
  return rgba;
}
