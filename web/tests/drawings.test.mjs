// Step 12: drawing on the chart, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { ALT, app, JUNE, open, page, pickAxis, pickZone, press, setInput, SHIFT, shows } from "./looks.mjs";
import { ask, deleteDrawings, at, forward, has, legend, memory, ohlc, openSession, session } from "./replay.mjs";

const CTRL = 2;
const RED = "#e6474e";
const saved = async (symbol = "EUR_USD") => (await ask(`/api/drawings?symbol=${symbol}`)).sort((a, b) => a.order - b.order);
const send = (method, body) =>
  fetch(`${app.url}/api/drawings`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const clear = async (symbol = "EUR_USD") => send("DELETE", deleteDrawings(symbol, await saved(symbol)));
const put = (drawings, symbol = "EUR_USD") =>
  send("PUT", { symbol, base: Object.fromEntries(drawings.map((d) => [d.id, null])), drawings: drawings.map((d, i) => ({ locked: false, order: i + 1, style: { color: "auto", width: 1, dash: "solid" }, ...d })) });
const begin = async (more = {}, tf = "4h") => (await clear(), await open({ tf, place: JUNE, ...more }, tf));
const drawn = (count) => until(`${count} saved drawings`, async () => (await saved()).length === count && saved());
const button = (title) => press(`[title="${title}"]`);
const trendLine = () => page.shortcut("KeyT", ALT);
const ray = () => page.shortcut("KeyJ", ALT);
const undo = () => page.shortcut("KeyZ", CTRL);
const redo = () => page.shortcut("KeyY", CTRL);
const pickTf = async (tf) => {
  await page.run(`[...document.querySelectorAll(".intervals button")].find((b) => b.innerText === "${tf}").click()`);
  await shows(tf);
};
const candleAt = async (time, tf, symbol = "EUR_USD") => (await ask(`/api/candles?symbol=${symbol}&tf=${tf}&before=${time + 1}&limit=1`)).candles[0];

/** Below the legend and left of the price axis. */
const AREA = { left: 58, top: 145, right: 1800, bottom: 1005 };
/** Where this color is on the chart: the borders of all its pixels. */
const find = async (color, area = AREA) => (await page.pixels()).find(color, area);
/** The middles of the blue rings of a selected line that goes down to the right. */
async function handles() {
  await page.move(900, 19);
  const box = await until("both handles", () => find("#2962ff"));
  return [[box.left + 5, box.top + 5], [box.right - 5, box.bottom - 5]];
}
/** The highest and lowest pixel of the candle at x. */
async function candleOn(x) {
  await page.move(900, 19);
  const { at } = await page.pixels();
  const rows = [];
  for (let y = AREA.top; y < AREA.bottom; y++) if (at(x, y) !== "#f4f4f4") rows.push(y);
  return { top: rows[0], bottom: rows.at(-1) };
}
const near = (a, b, far, what) => assert.ok(Math.abs(a - b) <= far, `${what}: ${a} and ${b}`);

/** Close to them, as a hand does it, and not exactly on them. */
async function highToLow() {
  const [from, to] = [await candleOn(689), await candleOn(1001)];
  await trendLine();
  await page.dragTo([689, from.top - 4], [1001, to.bottom + 5], { steps: 4 });
  // The minutes of the high and the low are asked for after drawing.
  const [line] = await until("the exact minutes", async () => {
    const list = await saved();
    return list[0]?.points.every((p) => p.time % 14400 !== 3600) && list;
  });
  return line;
}
/** Where red rays at the ends of a falling line start: exactly on the ends. */
async function ends() {
  await page.move(900, 19);
  const all = await until("the red rays", () => find(RED));
  const [high, low] = [await find(RED, { ...AREA, top: all.top, bottom: all.top + 1 }), await find(RED, { ...AREA, top: all.bottom, bottom: all.bottom + 1 })];
  // A ray starts in the middle of a pixel, which gets only half of its color.
  return [[high.left - 1, high.top], [low.left - 1, low.top]];
}
const style = (part) => ({ color: "auto", width: 1, dash: "solid", ...part });

test("from a high to a low on 4h: the same candles on 15m, 1m and D, in any timezone, on a log scale, after a reload", async () => {
  await begin();
  await page.move(689, 500);
  const first = await legend();
  await page.move(1001, 500);
  const second = await legend();
  const line = await highToLow();
  const [high, low] = line.points;
  assert.ok(first.includes(ohlc(await candleAt(high.time, "4h"))) && second.includes(ohlc(await candleAt(low.time, "4h"))), "the candles that were clicked");
  for (const tf of ["4h", "15m", "1m"]) {
    assert.equal((await candleAt(high.time, tf))[2], high.price, `the high on ${tf}`);
    assert.equal((await candleAt(low.time, tf))[3], low.price, `the low on ${tf}`);
  }
  await put([line, ...line.points.map((p, i) => ({ id: `ray-${i}`, tool: "horizontal-ray", points: [p], style: style({ color: RED }) }))]);

  const check = async (tf, what) => {
    const found = await ends();
    const { at } = await page.pixels();
    for (const [i, point] of [high, low].entries()) {
      const [x, y] = found[i];
      const candle = await candleAt(point.time, tf);
      await page.move(x, 500);
      assert.ok((await legend()).includes(ohlc(candle)), `${what}: ${await legend()} is ${ohlc(candle)}`);
      if (candle[i + 2] !== point.price) continue;
      const [inside, outside] = i ? [y - 1, y + 1] : [y + 1, y - 1];
      assert.notEqual(at(x, inside), "#f4f4f4", `${what}: the wick ends at the ${i ? "low" : "high"}`);
      assert.equal(at(x, outside), "#f4f4f4", `${what}: nothing beyond it`);
    }
    return found;
  };
  const show = (tf, spacing) => open({ tf, place: { time: Math.round((high.time + low.time) / 2), offset: 0, spacing } }, tf === "D" ? "1D" : tf);
  await show("4h", 6);
  await check("4h", "4h");
  await show("15m", 1.3);
  await check("15m", "15m");
  await show("D", 40);
  await check("D", "D");
  await show("4h", 9);
  await pickZone("Tokyo");
  const tokyo = await check("4h", "Tokyo");
  await pickAxis("Logarithmic");
  const logarithmic = await check("4h", "logarithmic");
  assert.deepEqual(logarithmic.map(([x]) => x), tokyo.map(([x]) => x));
  // On the log scale a click still finds the line, also halfway.
  const [middle] = [[(logarithmic[0][0] + logarithmic[1][0]) / 2, (logarithmic[0][1] + logarithmic[1][1]) / 2]];
  await page.click(...middle);
  await until("a selected line", () => has('.style-bar[aria-label="Trend line"]'));
  for (const [i, ring] of (await handles()).flat().entries()) near(ring, logarithmic.flat()[i], 1, "the line ends where the rays start");
  await page.key("Escape");
  await page.reload();
  await shows("4h");
  await until("the same places after a reload", async () => (await ends()).flat().join() === logarithmic.flat().join());
  await pickTf("1m");
  await pickTf("4h");
  assert.deepEqual((await saved()).find((d) => d.id === line.id).points, line.points, "none of this changed the points");
  assert.deepEqual(page.errors, []);
});

test("drawing and dragging, slowly or in one jump, never moves the chart", async () => {
  await begin();
  const legends = async () => {
    const all = [];
    for (const x of [100, 900, 1790]) (await page.move(x, 700), all.push(await legend()));
    return all;
  };
  const [before, picture] = [await legends(), (await page.move(900, 19), await page.chart())];
  const still = async (what) => assert.deepEqual(await legends(), before, what);
  for (const steps of [1, 2, 25]) {
    await trendLine();
    await page.dragTo([300, 700], [1300, 300], { steps, modifiers: CTRL });
    await still(`drawn in ${steps}`);
  }
  const [a, b, c] = await drawn(3);
  assert.deepEqual([a.points, b.points], [b.points, c.points], "all the same");
  // By its middle and by its end.
  await page.dragTo([800, 500], [900, 640], { steps: 1 });
  await still("moved");
  await until("a moved line", async () => (await saved()).some((d) => d.points[0].time > a.points[0].time && d.points[1].price < a.points[1].price));
  await page.dragTo([1400, 440], [1500, 200], { steps: 1, modifiers: CTRL });
  await still("one end moved");
  // Escape while dragging: as if nothing happened.
  const list = await saved();
  await page.dragTo([1500, 200], [600, 900], { steps: 3, during: () => page.key("Escape") });
  await still("cancelled");
  assert.deepEqual(await saved(), list);
  // Escape halfway through drawing puts the tool away.
  await ray();
  await page.key("Escape");
  await trendLine();
  await page.click(400, 800);
  await page.move(700, 850);
  await page.key("Escape");
  await page.click(500, 850);
  assert.equal((await saved()).length, 3);
  await button("Remove drawings");
  await press(".draw-group .menu button", "Remove 3 drawings");
  await drawn(0);
  await page.move(900, 19);
  assert.equal(await page.chart(), picture, "not a pixel is different");
  // And beside a drawing the chart still scrolls.
  await page.drag(900, 700, 800);
  assert.notDeepEqual(await legends(), before);
  assert.deepEqual(page.errors, []);
});

test("rings only on the points that are placed, and gone with the first press beside the line", async () => {
  await begin();
  const rings = () => find("#2962ff");
  await trendLine();
  await page.move(600, 850);
  assert.equal(await rings(), undefined, "none before the first click");
  await page.click(600, 850);
  await page.move(900, 900);
  const one = await until("the first ring", rings);
  near(one.left, 595, 6, "at the first point");
  near(one.right, 605, 6, "and not at the mouse");
  await page.click(900, 900);
  await page.move(900, 19);
  await until("both rings", async () => (await rings())?.right > 890);
  assert.ok(await has(".style-bar"));
  // With the button still down, whether the chart moves with it or not.
  for (const steps of [0, 10]) {
    await page.click(750, 875);
    await until("selected", () => has(".style-bar"));
    await page.dragTo([1000, 750], [1100, 750], {
      steps,
      during: async () => {
        await until("no style bar", async () => !(await has(".style-bar")));
        assert.equal(await rings(), undefined, `gone at once, ${steps} steps`);
      },
    });
    assert.equal(await rings(), undefined);
  }
  assert.equal((await saved()).length, 1);
  assert.deepEqual(page.errors, []);
});

test("20 mixed actions, undone and redone one by one", async () => {
  await begin();
  const states = [[]];
  const did = async (what) => {
    const before = JSON.stringify(states.at(-1));
    states.push(await until(what, async () => {
      const [list, again] = [await saved(), (await new Promise((done) => setTimeout(done, 80)), await saved())];
      return JSON.stringify(list) !== before && JSON.stringify(list) === JSON.stringify(again) && list;
    }));
  };
  const draw = async (from, to) => (await trendLine(), await page.dragTo(from, to, { modifiers: CTRL }), await did("a line"));
  const pick = async (title, name) => (await button(title), await press(".style-popup .menu button", name), await did(name));
  await draw([300, 800], [600, 900]);
  await draw([800, 200], [1200, 200]);
  await pick("Thickness", "3px");
  await pick("Line style", "Dashed line");
  await button("Color");
  await button(RED);
  await did("red");
  await page.dragTo([1000, 200], [1000, 260]);
  await did("moved");
  await page.dragTo([1200, 260], [1300, 400], { modifiers: CTRL });
  await did("an end moved");
  await button("Lock");
  await did("locked");
  await page.dragTo([800, 260], [700, 300]);
  await button("Unlock");
  await did("unlocked, not moved");
  assert.deepEqual(states.at(-1), states.at(-3));
  await ray();
  await page.click(1400, 850);
  await did("a ray");
  await page.rightClick(1500, 850);
  await press(".candle-menu button", "Copy");
  await did("copied");
  await page.key("Delete");
  await did("deleted");
  await page.click(450, 850);
  await page.rightClick(450, 850);
  await press(".candle-menu button", "Bring to front");
  await did("in front");
  assert.equal(states.at(-1).at(-1).id, states[1][0].id);
  await button("Drawing settings");
  await setInput("Price 1", "1.08");
  await press(".drawing-settings .pick");
  await did("an exact price");
  assert.equal(states.at(-1).at(-1).points[0].price, 1.08);
  await pick("Thickness", "2px");
  await pick("Line style", "Dotted line");
  await page.key("Escape");
  await draw([1500, 200], [1700, 300]);
  await page.key("Backspace");
  await did("deleted again");
  await draw([200, 900], [300, 950]);
  await button("Remove drawings");
  await press(".draw-group .menu button", "Remove 4 drawings");
  await did("all removed");
  assert.equal(states.length, 21, "20 actions");

  const reaches = (i, what) => until(what, async () => JSON.stringify(await saved()) === JSON.stringify(states[i]));
  for (let i = 19; i >= 0; i--) (await undo(), await reaches(i, `undo to ${i}`));
  assert.ok(await page.run(`document.querySelector('[title="Undo (Ctrl+Z)"]').disabled`));
  for (let i = 1; i <= 20; i++) (await redo(), await reaches(i, `redo to ${i}`));
  assert.ok(await page.run(`document.querySelector('[title="Redo (Ctrl+Y)"]').disabled`));
  // With the buttons, and all in one go.
  for (let i = 0; i < 9; i++) await page.run(`document.querySelector('[title="Undo (Ctrl+Z)"]').click()`);
  await reaches(11, "nine at once");
  assert.deepEqual(page.errors, []);
});

test("magnet previews both anchors on the crosshair before clicking", async () => {
  await begin();
  const { top } = await candleOn(689);
  const { bottom } = await candleOn(1001);
  const crosshair = async (expected) => {
    const line = await find("#9c9c9c", { left: 60, right: 120, top: expected - 2, bottom: expected + 3 });
    assert.ok(line, `crosshair at ${expected}`);
  };
  await trendLine();
  await page.move(689, top - 8);
  await crosshair(top);
  assert.deepEqual(await saved(), []);
  await page.move(689, top - 60);
  await crosshair(top - 60);
  await page.click(689, top - 8);
  await page.move(1001, bottom + 8);
  await crosshair(bottom);
  await page.click(1001, bottom + 8);
  await drawn(1);
  await crosshair(bottom + 8);
  const [first, last] = await handles();
  near(first[1], top, 2, "first anchor");
  near(last[1], bottom, 2, "second anchor");

  await press('[aria-label="Magnet strength"]');
  await press(".draw-group .menu button", "Strong magnet");
  await ray();
  await page.move(689, top - 60);
  await crosshair(top);
  await page.key("Escape");
  await crosshair(top - 60);
  assert.equal((await saved()).length, 1);
  assert.deepEqual(page.errors, []);
});

test("magnet weak and strong, Ctrl switches it for a moment, Shift holds 45 degrees", async () => {
  await begin();
  const { top } = await candleOn(689);
  await page.move(689, 500);
  const candle = await candleAt((await rayAt(689, top - 8)).points[0].time, "4h");
  assert.ok((await legend()).includes(ohlc(candle)));
  const prices = candle.slice(1, 5);
  const price = async (y, modifiers) => (await rayAt(689, y, modifiers)).points[0].price;
  assert.equal(await price(top - 8), candle[2], "close to the high");
  assert.ok(!prices.includes(await price(top - 60)), "too far for the weak magnet");
  assert.ok(!prices.includes(await price(top - 8, CTRL)), "Ctrl turns it off");
  await press('[aria-label="Magnet strength"]');
  await press(".draw-group .menu button", "Strong magnet");
  assert.equal(await price(top - 60), candle[2], "far, with the strong magnet");
  await button("Magnet (hold Ctrl to switch)");
  assert.ok(!prices.includes(await price(top - 8)), "off");
  assert.equal(await price(top - 60, CTRL), candle[2], "Ctrl turns it on, as strong as it was");
  assert.deepEqual([(await memory()).drawing.magnet, (await memory()).drawing.strength], [false, "strong"]);

  await clear();
  await page.reload();
  await shows("4h");
  await trendLine();
  await page.dragTo([600, 850], [800, 670], { modifiers: SHIFT });
  await drawn(1);
  const [start, end] = await (async () => {
    await page.move(900, 19);
    const box = await until("rings", () => find("#2962ff"));
    return [[box.left, box.bottom], [box.right, box.top]];
  })();
  near(end[0] - start[0] - 10, start[1] - end[1] - 10, 2, "as far right as up");
  await page.key("Escape");
  await trendLine();
  await page.dragTo([600, 900], [900, 930], { modifiers: SHIFT });
  const flat = (await drawn(2)).at(-1).points;
  assert.equal(flat[0].price, flat[1].price);
  assert.ok(flat[1].time > flat[0].time);
  assert.deepEqual(page.errors, []);
});
/** Draws a ray and takes it away again. */
async function rayAt(x, y, modifiers = 0) {
  await ray();
  await page.dragTo([x, y], [x, y], { steps: 1, modifiers });
  const [made] = await drawn(1);
  await page.key("Delete");
  await drawn(0);
  return made;
}

test("keep drawing, lock all, hide all, and the last tool of the group", async () => {
  await begin();
  const on = (title) => page.run(`document.querySelector('.left [title="${title}"]').getAttribute("aria-pressed") === "true"`);
  assert.ok((await on("Magnet (hold Ctrl to switch)")) && (await on("Cursor")));
  await press('[aria-label="Trend lines"]');
  await press(".draw-group .menu button", "Horizontal ray");
  assert.ok((await on("Horizontal ray (Alt+J)")) && !(await on("Cursor")));
  await page.click(500, 850);
  await drawn(1);
  assert.ok(await on("Cursor"), "one drawing and back to the cursor");
  await button("Keep drawing");
  await button("Horizontal ray (Alt+J)");
  await page.click(500, 880);
  await page.click(500, 910);
  await drawn(3);
  assert.ok(await on("Horizontal ray (Alt+J)"));
  await page.key("Escape");
  await button("Lock all drawings");
  const list = await saved();
  await page.dragTo([700, 850], [800, 700]);
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(await saved(), list, "locked");
  await button("Hide all drawings");
  await page.move(900, 19);
  const hidden = await page.chart();
  await page.reload();
  await shows("4h");
  await until("still hidden", async () => (await page.chart()) === hidden);
  assert.ok((await on("Keep drawing")) && (await on("Lock all drawings")) && (await on("Hide all drawings")));
  await page.click(700, 850);
  assert.ok(!(await has(".style-bar")), "what is hidden can't be selected");
  await trendLine();
  assert.ok(!(await on("Hide all drawings")), "drawing shows them again");
  await page.key("Escape");
  await page.move(900, 19);
  assert.notEqual(await page.chart(), hidden);
  assert.deepEqual(page.errors, []);
});

test("save as default, and each symbol has its own drawings", async () => {
  await clear("XAU_USD");
  await begin();
  await trendLine();
  await page.dragTo([600, 850], [800, 900]);
  await button("Thickness");
  await press(".style-popup .menu button", "2px");
  await until("2px", async () => (await saved())[0].style.width === 2);
  await page.rightClick(700, 875);
  await press(".candle-menu button", "Save as default");
  await page.reload();
  await shows("4h");
  await trendLine();
  await page.dragTo([1000, 850], [1200, 900]);
  assert.deepEqual((await drawn(2)).map((d) => d.style.width), [2, 2]);
  await press(".symbol-button");
  await press(".symbol .menu button", "XAU");
  await until("gold", async () => (await legend()).startsWith("Gold"));
  assert.ok(await page.run(`document.querySelector('[title="Remove drawings"]').disabled`));
  assert.ok(await page.run(`document.querySelector('[title="Undo (Ctrl+Z)"]').disabled`), "undo is about what you see");
  await ray();
  await page.click(900, 850);
  assert.equal((await drawnGold()).style.width, 1, "another tool keeps its own style");
  assert.equal((await saved()).length, 2);
  await clear("XAU_USD");
  assert.deepEqual(page.errors, []);
});
const drawnGold = () => until("a ray on gold", async () => (await saved("XAU_USD"))[0]);

test("a line from a month ago passes the same candle before and after its start is loaded", async () => {
  // Over Christmas, with days on which the calendar expects prices and there are none.
  const [from, to] = [at("2024-12-10T10:00Z"), at("2025-01-15T10:00Z")];
  const page5 = async (before) => (await ask(`/api/candles?symbol=EUR_USD&tf=5m&before=${before}&limit=5000`)).candles;
  let candles = await page5(to + 1);
  while (candles[0][0] > from) candles = [...(await page5(candles[0][0])), ...candles];
  const place = (time) => candles.findIndex(([start]) => start === time);
  const seen = at("2025-01-14T20:00Z");
  const [low, high] = [1.02, 1.05];
  const price = high + ((low - high) * (place(seen) - place(from))) / (place(to) - place(from));
  await clear();
  const line = { id: "long", tool: "trend-line", points: [{ time: from, price: high }, { time: to, price: low }], style: style({ width: 3 }) };
  await put([line, { id: "ray", tool: "horizontal-ray", points: [{ time: seen, price }], style: style({ color: RED }) }]);
  const crosses = async (what) => {
    await page.move(900, 19);
    let seen;
    await until(`${what}: the line at the start of the ray`, async () => {
      const start = await find(RED);
      if (!start) return false;
      const { at } = await page.pixels();
      // A line of 3 pixels has its own color in the middle, and is a bit paler at its edges.
      seen = [-1, 0, 1].map((down) => at(start.left - 1, start.top + down));
      return seen.includes("#464646");
    }).catch((e) => assert.fail(`${e.message}: ${seen}`));
  };
  const prices = { from: price - 0.004, to: price + 0.004 };
  await page.record().then(async (log) => {
    await open({ tf: "5m", place: { time: seen, offset: 0, spacing: 6 }, prices }, "5m");
    await crosses("its start isn't loaded");
    const oldest = async () => Math.min(...(await Promise.all(log.filter((e) => e.url.includes("/candles?") && e.answer).map((e) => e.answer))).flatMap((a) => a.candles.map((c) => c[0])));
    assert.ok((await oldest()) > from, "really not loaded");
    assert.ok(log.some((e) => e.url.includes("/api/drawings/places")));
    // Zoomed far out, more is loaded, and back in.
    await open({ tf: "5m", place: { time: seen, offset: 0, spacing: 0.5 }, prices }, "5m");
    await until("its start loaded", async () => (await oldest()) <= from, 15000);
    await crosses("its start is loaded");
  });
  page.stopRecording();
  assert.deepEqual(page.errors, []);
});

test("in a replay: right of the newest candle it follows the calendar, stays at its time, and nothing later is asked for", async () => {
  await clear();
  // The last hours before Christmas 2024. The calendar doesn't know that prices will stop.
  const start = at("2024-12-24T18:00Z");
  const holiday = at("2024-12-25T18:00Z");
  await put([{ id: "later", tool: "horizontal-ray", points: [{ time: holiday, price: 1.04 }], style: style({ color: RED }) }]);
  const log = await page.record();
  await openSession("EUR_USD", start, { tf: "1h", place: { time: null, offset: 60, spacing: 12 }, prices: { from: 1.035, to: 1.045 } }, open);
  const x = async () => (await page.move(900, 19), (await until("the ray", () => find(RED))).left);
  /** How many candles it is from the newest one. */
  const away = async () => {
    const left = await x();
    let i = 0;
    for (const last = await newestX(); last + 12 * i < left - 3; ) i++;
    return i;
  };
  const newestX = async () => {
    const { now } = await session();
    const [candle] = (await ask(`/api/candles?symbol=EUR_USD&tf=1h&before=${now}&limit=1`)).candles;
    for (let x = 1200; x > 950; x -= 6) {
      await page.move(x, 700);
      const before = await legend();
      await page.move(x - 12, 700);
      if ((await legend()) !== before && before.includes(ohlc(candle).slice(0, 9))) return x - 0;
    }
    return assert.fail("no newest candle");
  };
  const first = await away();
  near(first, 25, 1, "24 hours after the newest candle, which started an hour earlier");
  // A new one, right of now.
  await ray();
  await page.click(1600, 850);
  const made = (await drawn(2)).at(-1).points[0];
  assert.ok(made.time > start, "right of now is allowed");
  await forward();
  await until("an hour later", async () => (await session()).now === start + 3600);
  near(await away(), first - 1, 1, "one candle closer");
  assert.deepEqual((await saved()).at(-1).points[0], made, "kept, at the same time");
  for (const { url, answer } of log.filter((e) => e.answer && e.url.includes("/candles?"))) {
    const { candles } = await answer;
    if (!url.includes("/sessions/")) continue;
    assert.ok(candles.every(([time]) => time < start + 3600), url);
  }
  assert.ok(!log.some((e) => /\/api\/candles\?/.test(e.url)), "only the session's own calls");
  page.stopRecording();
  assert.deepEqual(page.errors, []);
});

test("Ctrl+Z with the button still down takes the drag back for good", async () => {
  await begin();
  await trendLine();
  await page.dragTo([300, 700], [1300, 300], { modifiers: CTRL });
  const [line] = await drawn(1);
  for (const [from, to] of [[[800, 500], [900, 640]], [[1300, 300], [1400, 500]]]) {
    await page.dragTo(from, to, { modifiers: CTRL, during: undo });
    await new Promise((done) => setTimeout(done, 200));
    assert.deepEqual(await saved(), [line], "as it was before");
  }
  // While a new one is drawn: that one goes, and the old one stays.
  await trendLine();
  await page.dragTo([400, 800], [1000, 900], { modifiers: CTRL, during: undo });
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(await saved(), [line]);
  await page.key("Escape");
  // Nothing was moved yet, so this undoes the line, and the mouse has nothing in its hand any more.
  await page.dragTo([800, 500], [900, 640], { steps: 0, during: undo });
  await drawn(0);
  assert.deepEqual(page.errors, []);
});

test("while the server is gone, drawing goes on and the chart says that it isn't saved", async () => {
  await begin();
  await app.stopServer();
  await trendLine();
  await page.dragTo([600, 850], [800, 900]);
  await until("the problem", async () => (await page.text(".drawing-problem"))?.includes("aren't saved yet"));
  assert.ok(await has(".style-bar"));
});
