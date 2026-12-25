// Step 19: how the report counts and lays out. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const model = await source("report/model.ts");
const { lay } = await source("report/pen.tsx");
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} isn't ${b}`);
const at = (text) => Date.parse(text) / 1000;
const ZONE = "Etc/GMT-6";

/** One trade that began at `opened` and took an hour. */
const trade = (id, profit, r, more = {}) => {
  const opened = more.opened ?? at("2025-01-06T08:00Z") + id * 86400;
  return { id, opening: id, side: "buy", lots: 1, open_lots: 0, opened, closed: opened + 3600, entry: 1.1, exit: 1.2, why: "closed", first_stop: r === null ? null : 1, target: null, best: { profit, r }, worst: { profit: 0, r: 0 }, session: "London", profit, pips: 1, r, unclear: false, note: "", tags: [], ...more };
};
const data = (trades) => ({ name: "A", symbol: "EURUSD", decimals: 5, zone: ZONE, theme: "setup", balance: 1000, results: { trades } });
const place = (...trades) => model.placed(data(trades));

test("the facts of any choice of trades", () => {
  const s = model.count(place(trade(1, 200, 2), trade(2, -100, -1), trade(3, -50, null), trade(4, 0, 0), trade(5, 1e-9, 0)));
  assert.deepEqual([s.trades, s.wins, s.losses, s.winningRun, s.losingRun], [5, 1, 2, 1, 2]);
  near(s.net, 50);
  near(s.rate, 0.2);
  near(s.factor, 200 / 150);
  near(s.r, 0.25);
  assert.deepEqual([s.winR, s.lossR, s.best, s.worst, s.time], [2, -1, 200, -100, 3600]);
  const none = model.count([]);
  assert.deepEqual([none.rate, none.factor, none.r, none.best, none.worst, none.expectancy, none.time], Array(7).fill(null));
  const good = model.count(place(trade(1, 5, 1)));
  assert.equal(good.factor, null, "nothing was lost");
  assert.ok(Object.is(good.given, 0), "and not -0");
});

test("every trade has its place in the account and on the user's clock", () => {
  // 19:30 UTC on Friday is Saturday 01:30 in UTC+6, and the end of January there already February.
  const [a, b] = place(trade(1, 100, 1, { opened: at("2025-01-31T19:30Z"), best: { profit: 150, r: 1.5 }, worst: { profit: -30, r: -0.3 } }), trade(2, -40, -1));
  assert.deepEqual([a.weekday, a.hour, a.month], [6, 1, 2025 * 12 + 1]);
  assert.deepEqual([a.before, a.after, a.high, a.low, b.before, b.after], [1000, 1100, 1150, 970, 1100, 1060]);
});

test("choosing trades, while a panel keeps its own kind whole", () => {
  const all = place(trade(1, 1, 1, { tags: ["a", "b"] }), trade(2, 1, 1, { tags: ["b"], side: "sell" }), trade(3, 1, 1, { session: null }));
  const ids = (pick) => all.filter((t) => model.fits(t, pick)).map((t) => t.id);
  assert.deepEqual(ids(undefined), [1, 2, 3]);
  assert.deepEqual(ids({ kind: "tag", value: "b" }), [1, 2]);
  assert.deepEqual(ids({ kind: "tag", value: model.NO_TAG }), [3]);
  assert.deepEqual(ids({ kind: "session", value: "London" }), [1, 2]);
  assert.deepEqual(ids({ kind: "cell", value: "2-14" }), [1]);
  assert.equal(model.across(all, { kind: "side", value: "sell" }, "tag").length, 1);
  assert.equal(model.across(all, { kind: "tag", value: "a" }, "tag").length, 3);
  const names = [["side", "sell"], ["weekday", "2"], ["hour", "9"], ["cell", "2-14"], ["month", String(2025 * 12 + 4)], ["tag", "x"]].map(([kind, value]) => model.nameOf({ kind, value }));
  assert.deepEqual(names, ["Short", "Tuesday", "09:00", "Tuesday 14:00", "May 2025", "x"]);
});

test("the sentence under the profit", () => {
  const say = (trades, pick) => {
    const all = place(...trades);
    return model.story(data(trades), all, model.count(all.filter((t) => model.fits(t, pick))), pick);
  };
  const [a, b] = [trade(1, 300, 1), trade(30, -20.5, -1)];
  assert.equal(say([a, b]), "$1,000 became $1,280 in 2 trades, from 7 Jan to 5 Feb 2025. On average a trade made $139.75 and took 1h 0m.");
  assert.equal(say([a]), "$1,000 became $1,300 in 1 trade, on 7 Jan 2025. On average a trade made $300.00 and took 1h 0m.");
  assert.equal(say([a, b], { kind: "month", value: String(2025 * 12 + 1) }), "1 trade of 2: only February 2025. On average a trade lost $20.50 and took 1h 0m.");
  assert.match(say([a, trade(400, 1, 1)]), /from 7 Jan 2025 to 10 Feb 2026\./);
});

test("columns of half an R, with the few far ones in the last", () => {
  assert.deepEqual(model.columns(place(trade(1, 1, null))), []);
  const names = (...rs) => model.columns(place(...rs.map((r, i) => trade(i + 1, r, r)))).map((c) => [c.name, c.trades.length]);
  assert.deepEqual(names(-1.02, -0.98, 0.01, 0.6), [["\u22121R", 2], ["\u22120.5R", 0], ["0R", 1], ["+0.5R", 1]]);
  const far = names(-30, 55, 10, 0);
  assert.deepEqual([far.length, far[0], far.at(-1)], [33, ["\u22126R down", 1], ["+10R up", 2]]);
});

test("bricks always fit in their column", () => {
  for (const most of [1, 9, 53, 300, 2000])
    for (const width of [9, 25, 60, 200, 900]) {
      const { size, gap, beside } = model.brickSize(most, width, 252);
      assert.ok(beside * (size + gap) - gap <= width, `${most} in ${width}`);
      if (size > 1) assert.ok(Math.ceil(most / beside) * (size + gap) <= 252, `${most} in ${width}`);
    }
  assert.equal(model.brickSize(4, 100, 252).size, 22);
});

test("the hours of the squares", () => {
  const hours = (...list) => model.hoursOf(list.map((hour) => ({ hour })));
  assert.deepEqual(hours(12), [9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(hours(0), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(hours(23, 22), [16, 17, 18, 19, 20, 21, 22, 23]);
  assert.deepEqual([hours(3, 20).length, hours(3, 20)[0], hours(0, 23).length], [18, 3, 24]);
});

test("how far below the best", () => {
  assert.deepEqual(model.dips([[1, 100], [2, 80], [3, 200], [4, 150]]), [[1, 0], [2, -0.19999999999999996], [3, 0], [4, -0.25]]);
  assert.deepEqual(model.ticks(0, 8.1, 4), [0, 2.5, 5, 7.5]);
  assert.deepEqual(model.ticks(0, 0.1, 4).length, 5);
});

test("dates under a time axis: days, months or years, never too many", () => {
  const texts = (from, until, most) => model.dates(at(from), at(until), ZONE, most).map((d) => d.text);
  assert.deepEqual(texts("2025-01-06T00:00Z", "2025-01-09T00:00Z", 10), ["7 Jan", "8 Jan", "9 Jan"]);
  assert.deepEqual(texts("2024-11-06T00:00Z", "2025-02-09T00:00Z", 10), ["Dec", "2025", "Feb"]);
  assert.deepEqual(texts("2020-03-06T00:00Z", "2025-02-09T00:00Z", 6), ["2021", "2022", "2023", "2024", "2025"]);
  for (const until of ["2025-01-06T03:00Z", "2025-02-20T00:00Z", "2026-02-20T00:00Z", "2040-02-20T00:00Z"]) assert.ok(texts("2025-01-06T00:00Z", until, 8).length <= 9, until);
  // Midnight in UTC+6.
  assert.equal(model.dates(at("2025-01-06T00:00Z"), at("2025-01-07T00:00Z"), ZONE, 5)[0].time, at("2025-01-06T18:00Z"));
});

test("the candles around a trade are few enough to see", () => {
  const minutes = (n) => model.frame({ opened: at("2025-01-06T08:00Z"), closed: at("2025-01-06T08:00Z") + n * 60 });
  assert.deepEqual([1, 46, 47, 690, 691, 3000, 20000, 300000].map((n) => minutes(n).tf), ["1m", "1m", "5m", "15m", "30m", "4h", "D", "W"]);
  for (const n of [0, 1, 500, 5000, 60000]) assert.ok(minutes(n).limit <= 94, `${n}`);
  const candles = [0, 300, 600].map((time) => [time, 1, 1, 1, 1, 1]);
  assert.deepEqual([60, 300, 301, 660, 9999].map((time) => model.candleAt(candles, time)), [0, 0, 0, 2, 2]);
});

test("the numerals: every sign of an amount, and only cents fade", () => {
  const { strokes } = lay("+$1,234,567,890.05");
  assert.deepEqual(strokes.map((s) => s.opacity), [...Array(15).fill(1), 0.4, 0.4, 0.4]);
  assert.ok(lay("\u221212.5%").strokes.every((s) => s.opacity === 1));
  assert.equal(model.fileName(" Öl: May/1 "), "l_May_1");
  assert.equal(model.fileName("§§"), "report");
});
