// Step 5: date ranges and watchlist numbers, worked out by hand. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { countIn, monthsBefore, RANGES } = await source("ranges.ts");
const { dayOf, fromWall } = await source("zones.ts");
const { statsOf } = await source("watchlist/stats.ts");

const at = (text) => Date.parse(text) / 1000;
/** A candle whose only interesting parts are its time and close. */
const candle = (time, close = 1) => [at(time), close, close, close, close, 0];

test("the buttons and their intervals", () => {
  assert.deepEqual(
    RANGES.map(([range, tf]) => `${range} ${tf}`),
    ["1D 1m", "5D 5m", "1M 30m", "3M 1h", "6M 2h", "YTD D", "1Y D", "5Y W", "All 1M"],
  );
});

test("the trading day begins at 17:00 New York", () => {
  assert.equal(dayOf(at("2024-02-14T21:59Z")), at("2024-02-14T00:00Z"));
  assert.equal(dayOf(at("2024-02-14T22:00Z")), at("2024-02-15T00:00Z"));
});

test("1D and 5D reach back to the same time of day, in trading days, over a weekend", () => {
  // Two candles a day, at 07:00 and 12:00 New York, from Monday 5 to Friday 9 February.
  const week = [5, 6, 7, 8, 9].flatMap((d) => [candle(`2024-02-0${d}T12:00Z`), candle(`2024-02-0${d}T17:00Z`)]);
  // Monday 12 February at 07:00: one day earlier is Friday 07:00, which itself isn't counted again.
  const list = [...week, candle("2024-02-12T12:00Z")];
  assert.equal(countIn(list, "1D"), 2, "Friday 12:00 and Monday 07:00");
  assert.equal(countIn(list, "5D"), 10, "from Monday 5 February 12:00");
  // Sunday evening has just begun Monday: the whole of Friday is still there.
  assert.equal(countIn([...week, candle("2024-02-11T22:00Z")], "1D"), 3);
  assert.equal(countIn(week.slice(0, 4), "5D"), 4, "fewer days than asked for: all of them");
});

test("months and years go back by the calendar", () => {
  assert.equal(monthsBefore(at("2024-05-31T00:00Z"), 3), at("2024-02-29T00:00Z"));
  assert.equal(monthsBefore(at("2024-01-15T00:00Z"), 1), at("2023-12-15T00:00Z"));
  const days = ["2023-12-29", "2024-01-02", "2024-02-14", "2024-02-15", "2024-03-14"].map((d) => candle(`${d}T12:00Z`));
  assert.equal(countIn(days, "1M"), 2, "after 14 February");
  assert.equal(countIn(days, "3M"), 5);
  assert.equal(countIn(days, "YTD"), 4);
  assert.equal(countIn(days, "All"), 5);
  assert.equal(countIn([], "1Y"), 0);
});

test("a time typed in a timezone", () => {
  assert.equal(fromWall(at("2024-02-14T00:00Z"), "Etc/GMT-6"), at("2024-02-13T18:00Z"));
  assert.equal(fromWall(at("2024-07-01T08:00Z"), "America/New_York"), at("2024-07-01T12:00Z"));
});

test("watchlist numbers", () => {
  // [date, close]; the last day has a high of 2.2 and a low of 1.8.
  const daily = [
    candle("2023-03-14T12:00Z", 0.5),
    candle("2023-12-29T12:00Z", 1),
    candle("2024-02-14T12:00Z", 1.25),
    candle("2024-03-07T12:00Z", 1.6),
    candle("2024-03-13T12:00Z", 2.5),
    [at("2024-03-14T12:00Z"), 2.4, 2.2, 1.8, 2, 0],
  ];
  // Three months before 14 March is 14 December, so 3M and 6M both go back to March 2023.
  const stats = statsOf(daily);
  assert.deepEqual([stats.last, stats.high, stats.low, stats.change, stats.changePercent], [2, 2.2, 1.8, -0.5, -20]);
  assert.deepEqual(
    stats.performance.map(([period, value]) => [period, value && Math.round(value * 100) / 100]),
    [["1W", 25], ["1M", 60], ["3M", 300], ["6M", 300], ["YTD", 100], ["1Y", 300]],
  );
  assert.equal(statsOf([]), undefined);
  assert.equal(statsOf([candle("2024-03-14T12:00Z")]).change, undefined);
});
