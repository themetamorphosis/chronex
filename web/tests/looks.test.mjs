// Step 4: chart types, settings, themes and timezones, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, SHIFT, JUNE, shows, open, press, pickType, pickZone, pickTheme, setInput, inView, survives } from "./looks.mjs";
import { source } from "./source.mjs";

const { heikinAshi, TYPES } = await source("chart/types.ts");
const { price } = await source("format.ts");

test("switching type, theme or timezone never moves the visible range, and each survives a reload", async () => {
  await open({ place: JUNE });
  const seen = await inView();
  assert.equal(new Set(seen).size, 3, "three different candles");
  const looks = new Set([await page.chart()]);
  for (const [type, name] of TYPES.flat()) {
    if (type === "candles") continue;
    await pickType(name);
    if (type !== "heikin") assert.deepEqual(await inView(), seen, name);
    looks.add(await page.chart());
    await survives(name);
  }
  assert.equal(looks.size, TYPES.flat().length, "every type looks different");
  await pickType("Candles");
  assert.deepEqual(await inView(), seen, "back to candles");
  for (const [pick, names] of [[pickTheme, ["Light", "Dark", "My setup"]], [pickZone, ["New York", "Kolkata", "Tokyo", "UTC+6"]]])
    for (const name of names) {
      const before = await page.chart();
      await pick(name);
      assert.deepEqual(await inView(), seen, name);
      assert.notEqual(await page.chart(), before, `${name} looks different`);
      await survives(name);
      assert.deepEqual(await inView(), seen, `${name} after a reload`);
    }
  assert.deepEqual(page.errors, []);
});

test("at the newest candle nothing moves either, also with volume", async () => {
  await open({ theme: "dark" });
  const seen = await inView();
  for (const name of ["New York", "Tokyo"]) {
    await pickZone(name);
    assert.deepEqual(await inView(), seen, name);
  }
  for (const name of ["Area", "Columns", "Bars"]) {
    await pickType(name);
    assert.deepEqual(await inView(), seen, name);
  }
});

test("the timezone moves the time of 4h candles, but not the date of daily ones", async () => {
  await open({ tf: "D", place: JUNE }, "1D");
  const before = await page.chart();
  await pickZone("Honolulu");
  assert.equal(await page.chart(), before);
  assert.match(await page.text(".clock"), /UTC-10$/);
});

test("Heikin Ashi shows averaged candles, also in the legend", async () => {
  await open({ type: "heikin" });
  await page.move(900, 19);
  const { candles } = await (await fetch(`${app.url}/api/candles?symbol=EUR_USD&tf=4h&limit=200`)).json();
  const [, o, h, l, c] = heikinAshi(candles).at(-1);
  const [O, H, L, C] = [o, h, l, c].map((p) => price(p, 5));
  await until("the averaged candle", async () => (await page.text(".legend")).includes(`O${O} H${H} L${L} C${C}`));
});

test("a changed color is seen at once, kept for its theme and can be taken back", async () => {
  await open({ place: JUNE }, "4h", true);
  // The newest candle has ended, so there is no countdown.
  const later = () => page.run("Date.now = () => 4e12");
  await later();
  await new Promise((done) => setTimeout(done, 600));
  await page.move(900, 19);
  const original = await page.chart();
  await press('[title="Settings"]');
  await setInput("Falling body", "#ff00aa");
  assert.ok((await page.pixels()).count("#ff00aa") > 300, "at once");
  await page.key("Escape");
  assert.equal(await page.text(".settings"), undefined, "Escape closes the window");
  await page.reload();
  await shows();
  await later();
  assert.ok((await page.pixels()).count("#ff00aa") > 300, "after a reload");
  await pickTheme("Dark");
  assert.equal((await page.pixels()).count("#ff00aa"), 0, "the other theme has its own");
  await pickTheme("My setup");
  await press('[title="Settings"]');
  await press(".settings .reset");
  await page.key("Escape");
  await page.move(900, 19);
  await new Promise((done) => setTimeout(done, 600));
  assert.equal(await page.chart(), original);
});

test("every other setting changes the chart and survives a reload", async () => {
  await open();
  let last = await page.chart();
  const changed = async (what) => {
    await page.key("Escape");
    const now = await page.chart();
    assert.notEqual(now, last, what);
    last = now;
    await survives(what);
    await press('[title="Settings"]');
  };
  await press('[title="Settings"]');
  for (const [name, color] of [["Background", "#fff8e0"], ["Rising body", "#aaffaa"], ["Rising border", "#00aa00"], ["Falling border", "#aa0000"], ["Rising wick", "#0000aa"], ["Falling wick", "#aa00aa"]]) {
    await setInput(name, color);
    await changed(name);
  }
  for (const name of ["Grid", "Volume", "Last price label"]) {
    await page.run(`[...document.querySelectorAll(".settings .row label")].find((l) => l.innerText.includes("${name}")).click()`);
    await changed(name);
  }
});

test("the countdown runs under the last price while its candle does", async () => {
  await open({}, "4h", true);
  const { candles } = await (await fetch(`${app.url}/api/candles?symbol=EUR_USD&tf=4h&limit=1`)).json();
  const clock = (left) => page.run(`Date.now = () => ${(candles[0][0] + 4 * 3600 - left) * 1000}`);
  const drawn = async () => (await new Promise((done) => setTimeout(done, 600)), page.chart());
  await clock(-10);
  const ended = await drawn();
  await clock(2488);
  const running = await drawn();
  assert.notEqual(running, ended, "it's shown");
  await clock(2400);
  assert.notEqual(await drawn(), running, "it counts");
  await clock(-10);
  assert.equal(await drawn(), ended, "it goes away at the end");
});

test("everything in the bars, menus and Settings is readable in every theme", async () => {
  for (const theme of ["setup", "light", "dark"]) {
    await open({ theme });
    for (const opener of [".symbol-button", ".interval-more > button", ".chart-types .tool", ".corner", ".clock", '[title="Settings"]']) {
      await press(opener);
      const poor = await page.run(`(() => {
        const rgb = (c) => c.match(/[\\d.]+/g).map(Number);
        const light = (c) => rgb(c).slice(0, 3).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const behind = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (rgb(c)[3] !== 0) return c; } return "rgb(255, 255, 255)"; };
        const words = document.createTreeWalker(document.querySelector(".screen"), NodeFilter.SHOW_TEXT);
        const poor = [];
        while (words.nextNode()) {
          const e = words.currentNode.parentElement;
          const [a, b] = [light(getComputedStyle(e).color), light(behind(e))].sort((x, y) => y - x);
          if ((a + 0.05) / (b + 0.05) < 4.5) poor.push(e.innerText);
        }
        return poor;
      })()`);
      assert.deepEqual(poor, [], `${theme} ${opener}`);
      await page.key("Escape");
    }
  }
});

test("colors of Light and Dark", async () => {
  for (const [theme, chart, gap, grid] of [["light", "#ffffff", "#ebebeb", "#d3d3d3"], ["dark", "#000000", "#222222", "#303030"]]) {
    await open({ theme });
    const { at, count } = await page.pixels();
    for (const [x, y, color] of [[900, 19, chart], [20, 700, chart], [1868, 300, chart], [900, 40, gap], [53, 500, gap]])
      assert.equal(at(x, y), color, `${theme} ${x},${y}`);
    const volume = theme === "light" ? ["#92d2cc", "#f7a9a7"] : ["#13534d", "#782a28"];
    for (const color of [grid, "#089981", "#f23645", ...volume]) assert.ok(count(color) > 300, `${theme} ${color}: ${count(color)}`);
  }
});

test("full screen and back", async () => {
  await open();
  const full = () => page.run("document.fullscreenElement !== null");
  await page.click(900, 19); // A browser allows it only after a real click or key, and a simulated key doesn't count.
  await page.shortcut("KeyF", SHIFT);
  await until("full screen", full);
  await page.shortcut("KeyF", SHIFT);
  await until("the normal screen", async () => !(await full()));
});

test("save image downloads the chart with its legend", async () => {
  const folder = mkdtempSync(join(tmpdir(), "chronex-image-"));
  try {
    await page.downloadTo(folder);
    await open();
    await press('[title="Save image"]');
    const name = await until("the picture", () => readdirSync(folder).find((file) => file.endsWith(".png")));
    assert.match(name, /^EURUSD_4h_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.png$/);
    const png = readFileSync(join(folder, name));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1814, 998], "the chart library rounds to even numbers");
    const dark = await page.run(`(async () => {
      const picture = await createImageBitmap(await (await fetch("data:image/png;base64,${png.toString("base64")}")).blob());
      const canvas = Object.assign(document.createElement("canvas"), { width: 500, height: 40 });
      const context = canvas.getContext("2d");
      context.drawImage(picture, 0, 0);
      return context.getImageData(0, 0, 500, 40).data.filter((v, i) => i % 4 === 0 && v < 120).length;
    })()`);
    assert.ok(dark > 200, `the legend is in it: ${dark} dark pixels`);
    assert.deepEqual(page.errors, []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the chart has no logo, and Settings credits the library", async () => {
  await open();
  assert.equal(await page.run(`document.querySelectorAll(".chart a, #tv-attr-logo").length`), 0);
  await press('[title="Settings"]');
  assert.ok((await page.text(".settings .credit")).includes("Lightweight Charts"));
  assert.deepEqual(page.errors, []);
});
