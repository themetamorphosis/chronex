// Step 13: the numbers of a position, what dragging does, and what is remembered. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { Finer } = await source("drawings/Finer.ts").catch(() => ({}));
const { figures, longPosition, result, shortPosition } = await source("drawings/tools/position.ts");
const { rectangle } = await source("drawings/tools/rectangle.ts");
const { simplify } = await source("drawings/geometry.ts");
const { FAVORITES, optionsOf } = await source("drawings/options.ts");
const { Places } = await source("drawings/places.ts");
const { STANDARD } = await source("drawings/model.ts");
const { standardOf, TOOLS } = await source("drawings/tools/index.ts");

const points = (entry, target, stop, time = 100, right = 200) => [entry, target, stop, entry].map((price, i) => ({ time: i === 3 ? right : time, price }));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is ${b}`);

test("the same numbers as in the user's TradingView: 3.92, 17135, 1979.78 and 750", () => {
  // From the user's picture: an account of 1000, risk 25%, target 0.05718 and stop loss 0.01459 away. The percents give the entry.
  const long = points(1.12066, 1.17784, 1.10607);
  const style = { ...standardOf("long-position"), account: 1000, risk: 25 };
  const market = { decimals: 5, newest: 60, candles: [[60, 1.0697, 1.0698, 1.0696, 1.06971, 1]] };
  const [left, target, stop, right] = [{ x: 362, y: 416 }, { x: 362, y: 70 }, { x: 362, y: 504 }, { x: 501, y: 416 }];
  const notes = longPosition.notes([left, target, stop, right], { points: long, style }, market);
  assert.deepEqual(notes.map((note) => note.lines), [
    ["Target: 0.05718 (5.102%) 571.8, Amount: 1979.78"],
    ["Open PnL: \u22120.05095, Qty: 17135", "Risk/reward ratio: 3.92"],
    ["Stop: 0.01459 (1.302%) 145.9, Amount: 750"],
  ]);
  assert.deepEqual(notes.map((note) => [note.at.x, note.above, note.color]), [[431.5, true, "#ffffff"], [431.5, true, "#808080"], [431.5, false, "#808080"]]);
});

test("risk and reward worked out by hand, for a short on gold", () => {
  // $10,000, 1% is $100. 4 dollars to the stop loss: 25 ounces. 10 dollars to the target: $250.
  const short = { points: points(2300, 2290, 2304), style: standardOf("short-position") };
  const { units, ratio, atTarget, atStop } = figures(short);
  [[units, 25], [ratio, 2.5], [atTarget, 10250], [atStop, 9900]].forEach(([a, b]) => near(a, b));
  const pixels = [{ x: 0, y: 100 }, { x: 0, y: 200 }, { x: 0, y: 60 }, { x: 100, y: 100 }];
  const notes = shortPosition.notes(pixels, short, { decimals: 3, newest: 60, candles: [[60, 2300, 2300, 2300, 2301, 1]] });
  assert.equal(notes[0].lines[0], "Target: 10.000 (0.435%) 1000.0, Amount: 10250");
  assert.ok(notes[1].lines[0].startsWith("Open PnL: \u22121.000, Qty: 25"));
  assert.deepEqual(notes.map((note) => note.above), [false, false, true], "the text of the target is on the target's side");
});

test("open until the price touches a level, and then closed there", () => {
  const long = points(10, 12, 9, 100, 100_000);
  const market = (...rows) => ({ decimals: 5, newest: rows.at(-1)[0], candles: rows.map(([time, high, low, close]) => [time, close, high, low, close, 1]) });
  const of = (...rows) => result(long, true, market(...rows));
  assert.deepEqual(of([60, 10.5, 9.8, 10.1], [120, 11, 10, 10.5]), { closed: false, difference: 0.5 });
  assert.deepEqual(of([60, 10.5, 9.8, 10.1], [120, 12, 10, 11], [180, 11, 8, 8]), { closed: true, difference: 2 });
  assert.deepEqual(of([60, 10.5, 9.8, 10.1], [120, 12, 9, 11]), { closed: true, difference: -1 }, "both: the stop loss counts");
  assert.deepEqual(of([60, 11.5, 11, 11], [120, 12.5, 11, 12.5]), { closed: false, difference: 2.5 }, "never entered, so nothing is closed");
  assert.equal(result(long, true, market([120, 11, 10, 10])), undefined, "the entry isn't loaded");
  assert.equal(result(long, true, { ...market([60, 11, 10, 10]), newest: 999 }), undefined, "the newest isn't loaded");
  assert.deepEqual(result(points(10, 8, 11, 100, 999), false, market([60, 10.5, 9.8, 10], [120, 10, 8, 9])), { closed: true, difference: 2 });
});

test("dragging a position never turns it around", () => {
  const long = points(1.1, 1.12, 1.09);
  const drag = (handle, time, price) => longPosition.drag(long, handle, { time, price }, 5).map((p) => [p.time, p.price]);
  assert.deepEqual(drag(1, 150, 1.13), [[100, 1.1], [100, 1.13], [100, 1.09], [200, 1.1]], "only the target's price");
  assert.equal(drag(1, 150, 1.0)[1][1], 1.10001);
  assert.equal(drag(2, 150, 1.2)[2][1], 1.09999);
  assert.deepEqual(drag(0, 120, 1.105), [[120, 1.105], [120, 1.12], [120, 1.09], [200, 1.105]], "the levels stay at their prices");
  assert.deepEqual(drag(0, 300, 1.2), [[100, 1.11999], [100, 1.12], [100, 1.09], [200, 1.11999]]);
  assert.deepEqual([drag(3, 400, 1.2)[3], drag(3, 50, 1.2)[3]], [[400, 1.1], [200, 1.1]]);
  assert.equal(shortPosition.drag(points(1.1, 1.09, 1.12), 1, { time: 1, price: 1.3 }, 5)[1].price, 1.09999);
  assert.ok(longPosition.refuse(points(1.1, 1.05, 1.0)) && longPosition.refuse(points(1.1, 1.2, 1.15)) && longPosition.refuse(points(1.1, 1.2, 1, 100, 100)));
  assert.equal(longPosition.refuse(long) ?? shortPosition.refuse(points(1.1, 1.09, 1.12)), undefined);
  // A new one on an axis that is upside down is still a long.
  const made = longPosition.make({ time: 1, price: 1.1 }, (right, down) => ({ time: 1 + right, price: 1.1 + down / 10000 }), 5);
  assert.ok(made[1].price > 1.1 && made[2].price < 1.1 && made[3].time > 1);
});

test("the eight handles of a rectangle, and the corner across", () => {
  const box = [{ time: 10, price: 1 }, { time: 20, price: 2 }];
  const to = { time: 15, price: 1.5 };
  const drag = (handle) => rectangle.drag(box, handle, to).map((p) => [p.time, p.price]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(drag), [
    [[15, 1.5], [20, 2]], [[10, 1], [15, 1.5]], [[10, 1.5], [15, 2]], [[15, 1], [20, 1.5]],
    [[15, 1], [20, 2]], [[10, 1], [15, 2]], [[10, 1.5], [20, 2]], [[10, 1], [20, 1.5]],
  ]);
  assert.equal(rectangle.drag(box, 1, to)[1], to, "the very same point, so its minute can still be found");
  assert.deepEqual([rectangle.across(box, 2), rectangle.across(box, 4)], [{ time: 10, price: 2 }, undefined]);
});

test("drawing by hand: fewer points, the same form, and a place inside the candle", () => {
  const wave = Array.from({ length: 300 }, (_, i) => ({ x: i * 3, y: Math.sin(i / 20) * 50 }));
  const kept = simplify(wave, 0.6);
  assert.ok(kept.length < 80 && kept[0] === 0 && kept.at(-1) === 299, `${kept.length} points`);
  assert.deepEqual(simplify([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }], 0.6), [0, 2, 3]);
  const candles = [0, 1, 2].map((i) => [1717977600 + i * 900, 1, 1, 1, 1, 1]);
  const places = new Places(() => ({ symbol: "EUR_USD", tf: "15m", candles, newest: candles[2][0] }), async () => [], () => {});
  for (const place of [0, 0.25, 1.4, 1.6, 2, 4.3]) near(Math.round(places.exactPlaceOf(places.exactTimeAt(place)) * 100) / 100, place);
  assert.equal(places.exactPlaceOf(candles[1][0]), 0.5, "the start of a candle is its left edge");
});

test("favorites and own colors are remembered, and damaged ones are not", () => {
  assert.deepEqual(FAVORITES, ["rectangle", "long-position", "horizontal-ray", "brush", "trend-line", "short-position"]);
  assert.ok(FAVORITES.every((name) => TOOLS.some((tool) => tool.name === name)));
  const good = { ...standardOf("long-position"), account: 5000, stop: { color: "#e6474e", opacity: 35 } };
  const saved = optionsOf({ favorites: ["brush", "nothing", "brush", "trend-line"], bar: false, barAt: { x: 5, y: 9, z: 1 }, styles: { "long-position": good } });
  assert.deepEqual([saved.favorites, saved.bar, saved.barAt, saved.styles], [["brush", "trend-line"], false, { x: 5, y: 9 }, { "long-position": good }]);
  assert.deepEqual(optionsOf({ favorites: [] }).favorites, [], "none is a choice too");
  const bad = [{ width: 0 }, { fill: { color: "red", opacity: 1 } }, { stop: { color: "#ffffff", opacity: 101 } }, { risk: 0 }, { risk: 101 }, { account: -1 }];
  for (const part of bad) assert.deepEqual(optionsOf({ styles: { rectangle: { ...STANDARD, ...part } }, barAt: { x: -4, y: "a" } }).styles, {}, JSON.stringify(part));
  assert.equal(optionsOf({ barAt: { x: -4, y: 3 } }).barAt, undefined);
});

test("a position begins where it is drawn, not where its candle does", async () => {
  const [ten, two] = [36000, 50400];
  const drawn = (minute) => points(1.1, 1.12, 1.09).map((p) => ({ ...p, time: minute }));
  const until = (list, right) => [...list.slice(0, 3), { ...list[3], time: right }];
  // The 4h candle of 10:00 touched 1.10000 at 10:01 and never again. After it the price only goes up.
  const candles = [[ten, 1.099, 1.105, 1.099, 1.104, 1], [two, 1.104, 1.125, 1.103, 1.124, 1]];
  const market = { decimals: 5, newest: two, candles };
  const minutes = [[ten + 60, 1.099, 1.1, 1.099, 1.1, 1], [ten + 13560, 1.104, 1.105, 1.103, 1.104, 1]];
  const since = (time) => minutes.filter(([start]) => start >= time);
  const afternoon = until(drawn(ten + 13560), 99999);
  assert.deepEqual(result(afternoon, true, { ...market, since }), { closed: false, difference: 1.124 - 1.1 }, "never entered");
  assert.deepEqual(result(until(drawn(ten + 60), 99999), true, { ...market, since }).closed, true, "from 10:01 on it was");
  assert.equal(result(afternoon, true, { ...market, since: () => undefined }), undefined, "not known yet");
  // A drawing from the start of the candle needs no minutes.
  assert.equal(result(until(drawn(ten), 99999), true, { ...market, since: () => assert.fail("asked") }).closed, true);
  // The same upside down.
  const turned = ([time, o, h, l, c, v]) => [time, 2.2 - o, 2.2 - l, 2.2 - h, 2.2 - c, v];
  const short = afternoon.map((p) => ({ ...p, price: 2.2 - p.price }));
  const down = { decimals: 5, newest: two, candles: candles.map(turned), since: (time) => since(time).map(turned) };
  assert.equal(result(short, false, down).closed, false);
});

test("the minutes from a moment to the end of its candle, never from after the replay", async () => {
  const start = Date.parse("2024-02-14T10:00Z") / 1000;
  const loaded = { symbol: "EUR_USD", tf: "4h", session: 3, now: start + 3600, candles: [[start, 1, 1, 1, 1, 1]], newest: start };
  let [now, asked, changes] = [loaded.now, 0, 0];
  globalThis.fetch = async (path) => {
    asked++;
    const { searchParams: query, pathname } = new URL(path, "http://test");
    assert.equal(pathname, "/api/sessions/3/candles");
    const until = Math.min(now, Number(query.get("before")));
    const candles = Array.from({ length: (until - start) / 60 }, (_, i) => [start + i * 60, 1, 1, 1, 1, 1]);
    return new Response(JSON.stringify({ candles: candles.slice(-Number(query.get("limit"))), now }));
  };
  const finer = new Finer(() => loaded, () => changes++);
  const settle = () => new Promise((done) => setTimeout(done, 10));
  const times = () => finer.since(start + 1800)?.map(([time]) => (time - start) / 60);
  assert.equal(times(), undefined);
  await settle();
  assert.deepEqual([times().length, times()[0], times().at(-1), asked, changes], [30, 30, 59, 1, 1]);
  now = loaded.now += 60;
  assert.equal(times().length, 30, "a little old until the next one is here");
  await settle();
  assert.equal(times().at(-1), 60);
  now = loaded.now -= 120;
  assert.equal(times(), undefined, "after going back nothing from later");
  await settle();
  assert.equal(times().at(-1), 58);
  assert.deepEqual(finer.since(start + 5 * 3600), [], "after the candle");
});

test("lot size, risk and available leverage set the drawing quantity and balances", () => {
  const style = { ...standardOf("long-position"), position: { lotSize: 100000, precision: 2 } };
  const long = points(1.1, 1.12, 1.09);
  const risk = figures({ points: long, style });
  assert.equal(risk.quantity, 0.1);
  near(risk.units, 10000);
  near(risk.atTarget, 10200);
  near(risk.atStop, 9900);
  const short = { ...style, position: { lotSize: 100, leverage: 2, precision: 2 } };
  const capped = figures({ points: points(2300, 2290, 2304), style: short });
  assert.equal(capped.capped, true);
  assert.equal(capped.quantity, 0.08);
  near(capped.units, 8);
  near(capped.atTarget, 10080);
  near(capped.atStop, 9968);
  const gold = { ...short, position: { lotSize: 100, leverage: 2, precision: 0 } };
  assert.equal(figures({ points: points(2300, 2290, 2304), style: gold }).quantity, 0);
});

test("position labels, lines and statistics can be configured independently", () => {
  const position = {
    lotSize: 100, precision: 2, compact: true, always: true, priceLabels: false,
    hidden: ["amount", "distance", "pnl", "pips", "percent"],
    entry: { color: "#112233", width: 2, dash: "dashed" },
    target: { color: "#228844", width: 3, dash: "solid" },
  };
  const style = { ...standardOf("short-position"), position, size: 14, textColor: "#880000" };
  const drawing = { points: points(2300, 2290, 2304), style };
  const pixels = [{ x: 0, y: 100 }, { x: 0, y: 95 }, { x: 0, y: 105 }, { x: 100, y: 100 }];
  const notes = shortPosition.notes(pixels, drawing, { decimals: 3 });
  assert.deepEqual(notes.map((n) => n.lines), [["TP: 10000 ticks"], ["Lots: 0.25 · R/R: 2.5"], ["SL: 4000 ticks"]]);
  assert.ok(notes[1].at.y < notes[0].at.y, "tight levels leave the three handles clear on an inverted axis");
  assert.equal(notes[1].font.textColor, "#880000");
  assert.deepEqual(shortPosition.labels(drawing.points, style), []);
  assert.deepEqual(shortPosition.shapes(pixels, drawing).lines.map((line) => line.slice(2)), [["#112233", "dashed", 2], ["#228844", "solid", 3]]);
  const saved = (position) => optionsOf({styles: {"short-position": { ...style, position }}}).styles;
  assert.deepEqual(saved(position)["short-position"], style);
  for (const bad of [{ leverage: 0 }, { precision: 1.5 }, { lotSize: -1 }, { hidden: ["invalid"] }, { target: { ...position.target, width: -1 } }])
    assert.deepEqual(saved(bad), {});
});
