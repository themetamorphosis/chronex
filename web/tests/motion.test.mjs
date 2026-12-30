// Step 21: sliding, gliding and zooming, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { JUNE, open, page, press } from "./looks.mjs";
import { ask, at, has, openSession, session } from "./replay.mjs";

const [CTRL, SHIFT] = [2, 8];
const Y = 500;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const place = () => page.run(`(() => { dispatchEvent(new Event("pagehide")); return JSON.parse(localStorage.getItem("chronex")).place; })()`);
const legendAt = async (x) => {
  await page.move(x, Y);
  return page.text(".legend");
};
/** Which pixel the candle that was at `from` is at now. */
async function find(legend, from, to) {
  for (let x = from; from < to ? x <= to : x >= to; x += from < to ? 3 : -3) if ((await legendAt(x)) === legend) return x;
}
/** The chart's picture until it no longer changes, and how long that took. */
async function rest() {
  const start = Date.now();
  let [last, now] = [undefined, await page.chart()];
  while (now !== last) {
    [last, now] = [now, (await wait(60), await page.chart())];
    assert.ok(Date.now() - start < 3000, "it comes to rest");
  }
}
const small = { ...JUNE, spacing: 6 };

for (const button of ["left", "right"])
  test(`with the ${button} button the chart glides on after letting go, and holding still first stops it`, async () => {
    await open({ place: small });
    const grabbed = await legendAt(700);
    // The library starts moving only after a few pixels, so in small steps.
    await page.dragTo([700, Y], [900, Y], { button, steps: 50 });
    await rest();
    const held = await find(grabbed, 880, 912);
    assert.ok(held, "without a glide the candle is under the mouse");
    const next = await legendAt(700);
    await page.dragTo([700, Y], [900, Y], { button, flick: true });
    await rest();
    const glided = await find(next, 903, 1070);
    assert.ok(glided > 910 && glided <= 1053, `it went on to ${glided}`);
    assert.equal(await has(".candle-menu"), false);
    assert.deepEqual(page.errors, []);
  });

/** Lets go in full speed and does something at once. Then nothing may move any more. */
const STOPS = {
  "a press": () => page.click(1000, Y),
  "a key": () => page.shortcut("KeyQ", 0),
  "a turn of the wheel": () => page.wheel(1000, Y, -1, SHIFT),
};
for (const [name, stop] of Object.entries(STOPS))
  test(`${name} stops a glide`, async () => {
    await open({ place: small });
    await page.run(`(() => {
      window.moves = [];
      const canvas = document.elementFromPoint(700, ${Y});
      window.flick = async () => {
        const send = (type, x, buttons) => canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: ${Y}, button: 2, buttons, bubbles: true, cancelable: true, view: window }));
        send("mousedown", 700, 2);
        for (let i = 1; i <= 6; i++) { await new Promise(requestAnimationFrame); send("mousemove", 700 + i * 30, 2); }
        send("mouseup", 880, 0);
      };
    })()`);
    await page.run("flick()");
    await stop();
    await page.run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    const [then, , later] = [await page.chart(), await wait(500), await page.chart()];
    assert.equal(later, then);
    assert.deepEqual(page.errors, []);
  });

test("the wheel makes candles a tenth wider and keeps the right edge, softly", async () => {
  await open({ place: { time: null, offset: 20, spacing: 6 } });
  await page.wheel(900, Y, -120);
  let now = await place();
  assert.ok(Math.abs(now.spacing - 6.6) < 0.01, `${now.spacing}`);
  assert.ok(Math.abs(now.offset - 20) < 1e-6);
  await page.wheel(900, Y, 120);
  now = await place();
  assert.ok(Math.abs(now.spacing - 6) < 0.01, "and back");
  // Quick notches add up, over several frames.
  const widths = await page.run(`(async () => {
    const it = document.elementFromPoint(900, ${Y});
    for (let i = 0; i < 3; i++) it.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, clientX: 900, clientY: ${Y}, bubbles: true, cancelable: true }));
    const seen = [];
    for (let i = 0; i < 40; i++) {
      await new Promise(requestAnimationFrame);
      dispatchEvent(new Event("pagehide"));
      dispatchEvent(new Event("mouseup"));
      seen.push(JSON.parse(localStorage.getItem("chronex")).place.spacing);
    }
    return [...new Set(seen)];
  })()`);
  assert.ok(widths.length > 4, `only ${widths}`);
  await wait(400);
  now = await place();
  assert.ok(Math.abs(now.spacing - 6 * 1.1 ** 3) < 0.02, `${now.spacing}`);
  assert.deepEqual(page.errors, []);
});

test("with Ctrl the candle under the mouse stays, with Shift the chart moves 80 pixels", async () => {
  await open({ place: small });
  const under = await legendAt(700);
  for (let i = 0; i < 4; i++) await page.wheel(700, Y, -120, CTRL);
  assert.equal(await legendAt(700), under);
  assert.ok(Math.abs((await place()).spacing - 6 * 1.1 ** 4) < 0.02);

  await open({ place: small });
  const before = await legendAt(700);
  await page.wheel(700, Y, 120, SHIFT);
  await page.move(620, Y);
  const near = await find(before, 614, 626);
  assert.ok(near, "80 pixels to the left");
  assert.equal((await place()).spacing, 6);
  assert.deepEqual(page.errors, []);
});

test("the right button also moves prices that were scaled by hand, and only sideways when they fit", async () => {
  const prices = { from: 1.06, to: 1.1 };
  const seen = () => page.run(`(() => { dispatchEvent(new Event("pagehide")); return JSON.parse(localStorage.getItem("chronex")).prices; })()`);
  for (const mode of ["regular", "logarithmic"]) {
    await open({ place: small, prices, axis: { mode, invert: false } });
    await page.dragTo([700, 400], [700, 500], { button: "right" });
    await wait(400);
    const now = await seen();
    const [low, high] = [now.from - prices.from, now.to - prices.to];
    assert.ok(low > 0.003 && low < 0.008, `${mode}: ${JSON.stringify(now)}`);
    assert.ok(Math.abs(low - high) < 0.0005, mode);
    await page.dragTo([700, 500], [700, 400], { button: "right" });
    await wait(400);
    const back = await seen();
    assert.ok(Math.abs(back.from - prices.from) < 1e-4 && Math.abs(back.to - prices.to) < 1e-4, `${mode}: ${JSON.stringify(back)}`);
  }
  await open({ place: small });
  await page.dragTo([700, 400], [760, 500], { button: "right" });
  await wait(400);
  assert.equal(await seen(), undefined);
  assert.deepEqual(page.errors, []);
});

test("the price axis follows softly, or at once when that is switched off", async () => {
  // Shift and the wheel move the candles in one frame, so what still changes after that is the price axis.
  const pictures = async () => {
    await page.move(900, Y);
    return page.run(`(async () => {
      const axis = document.elementFromPoint(1840, 300);
      document.elementFromPoint(900, ${Y}).dispatchEvent(new WheelEvent("wheel", { deltaY: -120, shiftKey: true, clientX: 900, clientY: ${Y}, bubbles: true, cancelable: true }));
      const canvas = [...axis.parentElement.querySelectorAll("canvas")][0];
      const seen = new Set();
      for (let i = 0; i < 40; i++) { await new Promise(requestAnimationFrame); seen.add(canvas.toDataURL()); }
      return seen.size;
    })()`);
  };
  // Until some move changes which prices fit.
  const most = async () => {
    let most = 0;
    for (let i = 0; i < 12; i++) most = Math.max(most, await pictures());
    return most;
  };
  await open({ place: small });
  assert.ok((await most()) > 6);
  await open({ place: small, smooth: false });
  assert.ok((await most()) <= 2);
  assert.deepEqual(page.errors, []);
});

test("switched off, or with less movement on the computer, nothing glides or eases", async () => {
  const flick = async () => {
    const grabbed = await legendAt(700);
    await page.dragTo([700, Y], [900, Y], { flick: true });
    await rest();
    // The library leaves out the first one or two steps of 20 pixels.
    assert.ok(await find(grabbed, 854, 904), "the candle is under the mouse");
  };
  await open({ place: small });
  await press('[title="Settings"]');
  await until("the settings", () => has(".settings"));
  const box = `[...document.querySelectorAll(".settings label")].find((l) => l.innerText.includes("Smooth zoom and scroll")).querySelector("input")`;
  assert.equal(await page.run(`${box}.checked`), true);
  await page.run(`${box}.click()`);
  await page.key("Escape");
  await flick();
  assert.equal(await page.run(`JSON.parse(localStorage.getItem("chronex")).smooth`), false);
  await page.reload();
  await until("the candles", async () => (await page.text(".legend"))?.includes(" O"));
  await flick();

  await page.prefer("prefers-reduced-motion", "reduce");
  try {
    await open({ place: small });
    await flick();
  } finally {
    await page.prefer("prefers-reduced-motion", "");
  }
  assert.deepEqual(page.errors, []);
});

test("in a replay a glide asks for nothing later, and a step stops it", async () => {
  const now = at("2024-06-12T13:00Z");
  await openSession("EUR_USD", now, { tf: "15m", place: { time: null, offset: 20, spacing: 1 } }, open);
  const { candles } = await ask(`/api/candles?symbol=EUR_USD&tf=15m&before=${now}&limit=5000`);
  const times = candles.map(([time]) => time);
  while (times.length < 25000) times.unshift(...(await ask(`/api/candles?symbol=EUR_USD&tf=15m&before=${times[0]}&limit=5000`)).candles.map(([time]) => time));
  const log = await page.record();
  // Every answer comes in the middle of a glide.
  await page.run(`(() => {
    const usual = window.fetch;
    let letGo = [];
    window.addEventListener("mouseup", () => setTimeout(() => { letGo.forEach((go) => go()); letGo = []; }, 100));
    window.fetch = async (url, ...more) => {
      const answer = await usual(url, ...more);
      if (String(url).includes("/candles?")) { window.late = (window.late ?? 0) + 1; await new Promise((go) => letGo.push(go)); }
      return answer;
    };
  })()`);
  const spot = async () => {
    const { time, offset } = await place();
    return time === null ? times.length - 1 + offset - 907 : times.indexOf(time) + offset;
  };
  for (const [from, to, count] of [[400, 1400, 14], [1400, 400, 12]])
    for (let i = 0; i < count; i++) {
      const before = await spot();
      await page.dragTo([from, Y], [to, Y], { flick: true, steps: 50 });
      await wait(450);
      const moved = Math.abs((await spot()) - before);
      assert.ok(moved > 960 && moved < 1160, `drag ${i} from ${from} moved ${moved} candles`);
    }
  const late = await page.run("window.late");
  assert.ok(late > 1, `${late} answers came while gliding, of ${log.length} requests`);
  await until("all answers", () => log.every((e) => e.done));
  const pages = log.filter((e) => e.url.includes("/candles?"));
  assert.ok(pages.length, "older candles came");
  for (const e of pages) {
    const { candles, now: until } = await e.answer;
    assert.equal(until, now);
    assert.ok(candles.every(([time]) => time + 900 <= now), e.url);
  }
  await page.dragTo([700, Y], [900, Y], { flick: true });
  await press('[title^="Step forward"]');
  await until("the step", async () => (await session()).now > now);
  await wait(50);
  const [then, , later] = [await page.chart(), await wait(500), await page.chart()];
  assert.equal(later, then);
  page.stopRecording();
  assert.deepEqual(page.errors, []);
});
