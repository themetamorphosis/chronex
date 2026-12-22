// Step 15: what is remembered of indicators, and where they are shown. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { indicatorsOf, isShown, KINDS, shapesOf, standardOf } = await source("indicators/kinds.ts");

test("the timings have the hours of the user's own chart", () => {
  const { settings } = standardOf("timings");
  assert.deepEqual(KINDS.timings.asks(settings), [
    { kind: "hours", zone: "Asia/Tokyo", start: "08:00", end: "14:00" },
    { kind: "hours", zone: "America/New_York", start: "08:30", end: "09:45" },
    { kind: "hours", zone: "Europe/London", start: "15:00", end: "17:00" },
    { kind: "moment", zone: "Europe/London", at: "07:00" },
    { kind: "moment", zone: "Europe/London", at: "08:00" },
    { kind: "moment", zone: "America/New_York", at: "07:00" },
    { kind: "moment", zone: "America/New_York", at: "08:00" },
  ]);
  const drawn = (part) => {
    const { boxes, lines } = shapesOf({ ...settings, ...part });
    return [...boxes, ...lines].map((it) => (it ? 1 : 0)).join("");
  };
  assert.equal(drawn({}), "1111111");
  assert.equal(drawn({ boxes: false }), "0001111");
  assert.equal(drawn({ lines: false }), "1110000");
  assert.equal(drawn({ asiaOutline: false }), "1111111");
  assert.equal(drawn({ asiaOutline: false, asiaBackground: false }), "0111111");
  assert.equal(drawn({ reversalBox: false, londonLines: false }), "1010011");
});

test("damaged memory never stops the app", () => {
  for (const nothing of [undefined, null, 5, "ema", {}, [null, 5, {}, { kind: "magic" }, { kind: "toString" }]]) assert.deepEqual(indicatorsOf(nothing), []);
  const [ema] = indicatorsOf([{ kind: "ema", settings: { length: 0, color: "red", width: 3 }, visible: { hours: { on: true, from: 0, to: 4 }, days: { on: false, from: 1, to: 1 } }, height: -1 }]);
  const standard = standardOf("ema");
  assert.deepEqual(ema.settings, { ...standard.settings, width: 3 });
  assert.deepEqual(ema.visible, { ...standard.visible, days: { on: false, from: 1, to: 1 } });
  assert.deepEqual([ema.id, ema.hidden, ema.height], [1, false, undefined]);
  const good = [{ id: 1, kind: "timings", ...standardOf("timings"), hidden: true, height: undefined }];
  assert.deepEqual(indicatorsOf(good), good);
  assert.equal(indicatorsOf([{ kind: "timings", settings: { asiaEnd: "25:00" } }])[0].settings.asiaEnd, "14:00");
});

test("every kind can be asked for as it comes", () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    const { settings, visible } = standardOf(name);
    assert.ok(kind.asks(settings).every((ask) => Object.values(ask).every((value) => value !== undefined)), name);
    for (const { color, below, width, show } of kind.plots) for (const key of [color, below, width, show]) assert.ok(key === undefined || settings[key] !== undefined, `${name} ${key}`);
    assert.deepEqual(Object.keys(visible), kind.units);
  }
});

test("shown on the chosen intervals only", () => {
  const it = { id: 1, kind: "ema", hidden: false, ...standardOf("ema") };
  for (const tf of ["1m", "7m", "45m", "1h", "90m", "4h", "D", "W", "1M", "12M"]) assert.ok(isShown(it, tf), tf);
  assert.ok(!isShown({ ...it, hidden: true }, "1h"));
  const some = { ...it, visible: { ...it.visible, minutes: { on: true, from: 5, to: 15 }, hours: { on: true, from: 1, to: 1 }, days: { on: false, from: 1, to: 1 } } };
  const shown = ["3m", "5m", "15m", "30m", "1h", "4h", "D", "W"].filter((tf) => isShown(some, tf));
  assert.deepEqual(shown, ["5m", "15m", "1h", "W"]);
  const timings = { id: 1, kind: "timings", hidden: false, ...standardOf("timings") };
  assert.ok(isShown(timings, "4h") && !isShown(timings, "D"));
});
