// Step 4: timezones, the end of a candle, Heikin Ashi and damaged settings, without a browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { countdown, DEFAULT_ZONE, endOf, offsetAt, offsetName, shifted, ZONES } = await source("zones.ts");
const { heikinAshi } = await source("chart/types.ts");
const { lookOf, THEMES } = await source("chart/look.ts");
const { clock } = await source("format.ts");
const { recall } = await source("memory.ts");
const at = (text) => Date.parse(text) / 1000;

test("timezones, also at the hour the clocks change", () => {
  assert.equal(offsetName(DEFAULT_ZONE, at("2024-07-01T00:00Z")), "UTC+6");
  assert.equal(clock(Date.parse("2026-12-22T09:18:31.900Z"), DEFAULT_ZONE), "15:18:31 UTC+6");
  for (const [zone, time, name] of [
    ["America/New_York", "2024-03-10T06:59Z", "UTC-5"],
    ["America/New_York", "2024-03-10T07:00Z", "UTC-4"],
    ["America/New_York", "2024-11-03T05:59Z", "UTC-4"],
    ["America/New_York", "2024-11-03T06:00Z", "UTC-5"],
    ["Europe/London", "2024-01-15T12:00Z", "UTC"],
    ["Europe/London", "2024-07-15T12:00Z", "UTC+1"],
    ["Asia/Kolkata", "2024-07-15T12:00Z", "UTC+5:30"],
  ])
    assert.equal(offsetName(zone, at(time)), name, `${zone} ${time}`);
  assert.equal(shifted(at("2024-07-15T12:00Z"), "America/New_York"), at("2024-07-15T08:00Z"));
});

test("clocks change only while the market is closed", () => {
  // From Friday 17:00 to Sunday 17:00 New York is at least Friday 22:00 to Sunday 21:00 UTC.
  for (const [zone] of ZONES)
    for (let time = at("2010-01-01T00:00Z"); time < at("2027-12-31T00:00Z"); time += 3600)
      if (offsetAt(zone, time) !== offsetAt(zone, time - 3600)) {
        const inWeek = (time / 3600 + 4 * 24) % (7 * 24); // Hours since Sunday 00:00 UTC.
        assert.ok(inWeek <= 21 || inWeek >= 5 * 24 + 22, `${zone} ${new Date(time * 1000).toISOString()}`);
      }
});

test("candles end where the server ends them, or on Friday when the weekend comes first", () => {
  // The same candles as in crates/core/src/timeframe.rs.
  for (const [tf, start, end] of [
    ["4h", "2024-03-08T14:00Z", "2024-03-08T18:00Z"],
    ["7m", "2024-02-14T21:55Z", "2024-02-14T22:00Z"],
    ["D", "2024-03-10T21:00Z", "2024-03-11T21:00Z"],
    ["W", "2024-03-10T21:00Z", "2024-03-15T21:00Z"],
    ["1M", "2024-01-31T22:00Z", "2024-02-29T22:00Z"],
    ["1M", "2024-02-29T22:00Z", "2024-03-29T21:00Z"],
    ["3M", "2024-03-31T21:00Z", "2024-06-28T21:00Z"],
    ["6M", "2024-06-30T21:00Z", "2024-12-31T22:00Z"],
    ["12M", "2024-12-31T22:00Z", "2025-12-31T22:00Z"],
  ])
    assert.equal(endOf(at(start), tf), at(end), `${tf} ${start}`);
});

test("countdown", () => {
  assert.deepEqual([41 * 60 + 28, 3 * 3600 + 5, 2 * 86400 + 3 * 3600, 0.4, 0, -5].map(countdown), ["41:28", "03:00:05", "2d 3h", "00:01", "", ""]);
});

test("Heikin Ashi", () => {
  const made = heikinAshi([[0, 10, 14, 8, 12, 1], [60, 12, 20, 11, 19, 1]]);
  assert.deepEqual(made, [[0, 11, 14, 8, 11, 1], [60, 11, 20, 11, 15.5, 1]]);
});

test("rising candles in My setup stay hollow on another background", () => {
  assert.equal(lookOf("setup", { background: "#ffffff" }).bodyUp, "#ffffff");
  assert.equal(lookOf("setup", { background: "#ffffff", bodyUp: "#00ff00" }).bodyUp, "#00ff00");
  assert.equal(lookOf("light", { background: "#eeeeee" }).bodyUp, "#089981");
});

test("damaged settings are left out", () => {
  const read = (saved) => {
    globalThis.localStorage = { getItem: () => JSON.stringify(saved) };
    return recall();
  };
  const bad = read({
    type: "renko", theme: "toString", zone: "Mars/Base", axis: { mode: "x", invert: true }, prices: { from: 2, to: 1 },
    changes: { setup: { bodyUp: "red", showGrid: "yes", grid: "#123456", other: "#123456" }, pink: {}, dark: null },
  });
  for (const part of ["type", "theme", "zone", "axis", "prices"]) assert.equal(bad[part], undefined, part);
  assert.deepEqual(bad.changes, { setup: { grid: "#123456" } });
  const good = {
    type: "heikin", theme: "dark", zone: "Asia/Tokyo", axis: { mode: "percent", invert: true }, prices: { from: 1, to: 2 },
    changes: { dark: { ...THEMES.dark.look } },
  };
  for (const [part, value] of Object.entries(good)) assert.deepEqual(read(good)[part], value, part);
});

test("settings saved under the app's earlier name are still read", () => {
  const read = (saved) => {
    globalThis.localStorage = { getItem: (key) => saved[key] ?? null };
    return recall().theme;
  };
  const dark = JSON.stringify({ theme: "dark" });
  assert.equal(read({ "tv-home": dark }), "dark");
  assert.equal(read({ "tv-home": dark, chronex: JSON.stringify({ theme: "light" }) }), "light");
});
