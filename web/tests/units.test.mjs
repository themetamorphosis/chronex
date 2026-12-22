// Interval names and dates, without a browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { crosshairDate, tradingDay } = await source("format.ts");
const { byLength, FAVORITES, GROUPS, inWords, label, parse } = await source("intervals.ts");
test("typed intervals", () => {
  for (const [typed, tf] of [
    ["7", "7m"], ["7m", "7m"], [" 15 ", "15m"], ["2h", "2h"], ["2H", "2h"], ["60", "1h"], ["240", "4h"], ["90", "90m"],
    ["5h", "300m"], ["24h", "D"], ["1440", "D"], ["1D", "D"], ["d", "D"], ["1w", "W"], ["1m", "1m"], ["1M", "1M"], ["3M", "3M"], ["12M", "12M"],
  ])
    assert.equal(parse(typed), tf, typed);
  for (const typed of ["", "0", "1441", "25h", "2D", "2W", "2M", "5s", "abc", "-5", "1.5", "999999"])
    assert.equal(parse(typed), undefined, typed);
});

test("interval names", () => {
  assert.deepEqual(["7m", "300m", "4h", "D", "W", "1M"].map(label), ["7m", "5h", "4h", "1D", "1W", "1M"]);
  assert.deepEqual(["1m", "7m", "300m", "D", "3M"].map(inWords), ["1 minute", "7 minutes", "5 hours", "1 day", "3 months"]);
  const all = GROUPS.flatMap(([, list]) => list);
  assert.equal(all.length, 18, "SPEC 3.2 has 18");
  for (const list of [all, FAVORITES]) {
    assert.deepEqual([...list].sort(byLength), list, "shortest first");
    for (const tf of list) assert.equal(parse(tf), tf);
  }
});

test("daily and longer candles carry the date they are named after", () => {
  const name = (start) => crosshairDate(tradingDay(Date.parse(start) / 1000));
  assert.equal(name("2024-03-10T21:00Z"), "Mon 11 Mar '24", "summer: Sunday 17:00 New York is Monday");
  assert.equal(name("2024-01-07T22:00Z"), "Mon 08 Jan '24", "winter");
  assert.equal(name("2024-02-29T22:00Z"), "Fri 01 Mar '24", "March");
});
