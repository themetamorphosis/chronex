// Step 22: what stays when the interval changes, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { inView, JUNE, open, page, pickAxis, press, shows } from "./looks.mjs";
import { ask, at, legend, ohlc, openSession, session } from "./replay.mjs";

const NAMES = { D: "1D", W: "1W" };
const small = { ...JUNE, spacing: 6 };
const newest = { time: null, offset: 35, spacing: 6 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const saved = () => page.run(`(() => { dispatchEvent(new Event("pagehide")); return JSON.parse(localStorage.getItem("chronex")); })()`);
/** How many pixels wide the candles' part is. */
const width = () => page.run(`document.querySelector(".canvas canvas").getBoundingClientRect().width`);

async function pick(tf) {
  await page.key("Escape");
  await press(".interval-more > button");
  await page.run(`[...document.querySelectorAll(".choice")].find((c) => c.innerText.trim() === ${JSON.stringify(NAMES[tf] ?? tf)}).querySelector(".pick").click()`);
  await shows(NAMES[tf] ?? tf);
  await page.move(900, 19);
  await wait(700); // Until it was saved, and later candles would have come.
}

/** The zoom, and how many candles there are from the newest one to the right edge. */
async function seen(tf, id) {
  const { place, prices } = await saved();
  const right = place.offset + ((await width()) / place.spacing - 1) / 2;
  if (place.time === null) return { spacing: place.spacing, distance: place.offset, prices };
  const { places } = await ask(`/api/drawings/places?symbol=EUR_USD&tf=${tf}&times=${place.time},4102444800${id ? `&session=${id}` : ""}`);
  return { spacing: place.spacing, distance: places[0] - places[1] + right, prices };
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} instead of ${b}`);

/** Goes through these intervals and back to the first. */
async function goThrough(first, others, id) {
  const [start, picture] = [await seen(first, id), await inView()];
  for (const tf of [...others, first]) {
    await pick(tf);
    const now = await seen(tf, id);
    near(now.spacing, start.spacing, `${tf} zoom`);
    near(now.distance, start.distance, `${tf} distance`);
    assert.deepEqual(now.prices, start.prices, `${tf} prices`);
  }
  assert.deepEqual(await inView(), picture, "the start is reached again");
  assert.deepEqual(page.errors, []);
  return start;
}

/** As dragging the price axis does. */
const scalePrices = async () => {
  await page.dragDown(1840, 400, 520);
  assert.ok((await saved()).prices, "the prices are scaled by hand");
};

for (const [name, place] of Object.entries({ "at the newest candle": newest, "scrolled back": { time: at("2026-06-01T12:00Z"), offset: 0, spacing: 6 } }))
  for (const byHand of [false, true])
    test(`${name}${byHand ? ", with prices scaled by hand" : ""}: zoom and distance stay`, async () => {
      await open({ place });
      if (byHand) await scalePrices();
      const { distance, prices } = await goThrough("4h", ["1h", "15m", "D"]);
      assert.equal(prices !== undefined, byHand);
      assert.ok(place === newest ? distance === 35 : distance < -100, `${distance}`);
    });

test("prices scaled by hand stay on a logarithmic axis", async () => {
  await open({ place: newest });
  await pickAxis("Logarithmic");
  await page.key("Escape");
  await scalePrices();
  await goThrough("4h", ["1h", "D"]);
});

test("the user's own part of a percent axis stays", async () => {
  await open({ place: newest, axis: { mode: "percent", invert: false }, prices: { from: -3, to: 2 } });
  const { prices } = await goThrough("4h", ["1h", "D"]);
  near(prices.from, -3, "from");
  near(prices.to, 2, "to");
});

test("another symbol, reset and a date fit the prices again", async () => {
  for (const change of [
    () => page.shortcut("KeyR", 1),
    async () => (await page.click(110, 19), await page.click(110, 92), await until("gold", async () => (await legend()).startsWith("Gold"))),
  ]) {
    await open({ place: newest });
    await scalePrices();
    await change();
    await until("fitted prices", async () => (await saved()).prices === undefined);
  }
});

test("many years back on 1m, and an interval with too few candles shows the oldest", async () => {
  await open({ tf: "1m", place: { ...small, time: at("2015-06-10T12:00Z") } }, "1m");
  const [start, first] = [await seen("1m"), await inView()];
  assert.ok(start.distance < -1_000_000);
  await pick("1M");
  const { candles } = await ask("/api/candles?symbol=EUR_USD&tf=1M&limit=5000");
  assert.ok(candles.length * 6 < (await width()) || (await seen("1M")).distance < 0);
  // Every candle or the oldest screenful is there.
  const shown = Math.min(candles.length, (await width()) / 6);
  const x = 56 + (candles.length * 6 < (await width()) ? (await width()) - shown * 6 + 3 : 3);
  await page.move(Math.round(x), 500);
  assert.ok((await legend()).includes(ohlc(candles[0])), `the oldest is at the left: ${await legend()}`);
  await pick("1m");
  near((await seen("1m")).distance, start.distance, "back on 1m");
  assert.deepEqual(await inView(), first);
  assert.deepEqual(page.errors, []);
});

test("in the middle of the history, where the newest candles aren't loaded", async () => {
  await open({ tf: "15m", place: { ...small, time: at("2025-01-15T12:00Z") } }, "15m");
  const { distance } = await goThrough("15m", ["5m", "1m", "30m"]);
  assert.ok(distance < -20_000, `${distance}`);
});

for (const [name, place] of Object.entries({ "at its newest candle": newest, "scrolled back": { ...small, time: at("2024-05-20T12:00Z") } }))
  test(`during a replay, ${name}`, async () => {
    const now = at("2024-06-12T13:47Z");
    const { id } = await openSession("EUR_USD", now, { tf: "4h", place }, open);
    const log = await page.record();
    await goThrough("4h", ["1h", "15m", "D"], id);
    page.stopRecording();
    const last = (await ask(`/api/sessions/${id}/candles?tf=1m&limit=1`)).candles[0][4];
    for (const tf of ["4h", "1h", "15m", "D"]) assert.equal((await ask(`/api/sessions/${id}/candles?tf=${tf}&limit=1`)).candles[0][4], last, tf);
    for (const entry of log) {
      if (!entry.url.includes("/candles")) continue;
      assert.match(entry.url, new RegExp(`/api/sessions/${id}/candles`), "only the session is asked");
      const answer = await entry.answer.catch(() => undefined);
      assert.ok(!answer || answer.candles.every(([time]) => time < now), "nothing after now");
      if (answer && !entry.url.includes("before=")) assert.equal(answer.candles.at(-1)[4], last, "the same last price");
    }
    assert.equal((await session()).now, now);
  });

test("moving the chart in between begins anew from there", async () => {
  await open({ place: small });
  await pick("1h");
  await page.dragTo([900, 500], [600, 500], { steps: 50 });
  await wait(600);
  await goThrough("1h", ["15m", "4h"]);
});

test("every frame of a change shows the old chart or the new one", async () => {
  /** What was drawn on the big canvases, frame by frame. */
  const watch = () => page.run(`(() => {
    window.frames = new Map();
    const usual = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...at) {
      if (this.canvas.width > 1000 && this.canvas.height > 500 && this.canvas.isConnected) {
        const frame = document.timeline.currentTime;
        window.frames.set(frame, (window.frames.get(frame) ?? "") + at.map((n) => n.toFixed(2)) + this.fillStyle + ";");
      }
      return usual.apply(this, at);
    };
  })()`);
  // Only frames with candles: moving the mouse draws a few things too.
  const drawn = async () => (await page.run("[...window.frames.values()]")).filter((ops) => ops.split(";").length > 100);
  const gold = { symbol: "XAU_USD", place: { ...small, time: at("2010-03-10T12:00Z") } };
  for (const [keepLeft, byHand, where] of [
    [undefined, false, { place: small }],
    [undefined, true, { place: small }],
    [undefined, false, gold],
    [true, false, { place: small }],
    [true, true, { place: small }],
    [true, false, gold],
  ]) {
    await open({ ...where, keepLeft });
    if (byHand) await scalePrices();
    await watch();
    await pick("1h");
    let before = (await drawn()).at(-1);
    assert.ok(before, "something was drawn");
    for (const tf of ["15m", "D", "4h"]) {
      await page.run("window.frames.clear()");
      await pick(tf);
      const frames = await drawn();
      const after = frames.at(-1);
      assert.notEqual(after, before, tf);
      const others = frames.filter((frame) => frame !== before && frame !== after).length;
      assert.equal(others, 0, `${tf}, by hand ${byHand}, left ${keepLeft}: ${others} of ${frames.length} frames show something else`);
      before = after;
    }
  }
});

test("with the setting, the date at the left edge stays", async () => {
  await open({ place: small });
  await press('[title="Settings"]');
  const box = `[...document.querySelectorAll(".settings label")].find((l) => l.innerText.includes("Keep the left edge")).querySelector("input")`;
  assert.equal(await page.run(`${box}.checked`), false, "off by default");
  await page.run(`${box}.click()`);
  await page.key("Escape");
  assert.equal((await saved()).keepLeft, true);

  const atTheLeft = async () => {
    const { place } = await saved();
    return { place, edge: place.offset - ((await width()) / place.spacing - 1) / 2 };
  };
  const [first, { candles }] = [await inView(), await ask(`/api/candles?symbol=EUR_USD&tf=4h&before=${JUNE.time + 1}&limit=1000`)];
  const { edge } = await atTheLeft();
  const left = candles.at(-1 + Math.round(edge))[0];
  for (const tf of ["1h", "15m", "D", "4h"]) {
    await pick(tf);
    const own = (await ask(`/api/candles?symbol=EUR_USD&tf=${tf}&before=${left + 1}&limit=1`)).candles[0];
    await page.move(56 + 3, 500);
    assert.ok((await legend()).includes(ohlc(own)), `${tf}: ${await legend()} instead of ${ohlc(own)}`);
    near((await saved()).place.spacing, 6, "zoom");
  }
  assert.deepEqual(await inView(), first, "the start is reached again");
  assert.deepEqual(page.errors, []);
});
