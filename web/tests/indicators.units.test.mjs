// Step 15: what is remembered of indicators, and where they are shown. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { Values } = await source("indicators/Values.ts");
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

// Only for its timers.
globalThis.window ??= globalThis;
const at = (text) => Date.parse(text) / 1000;
/** Values for candles that the test chooses. `answer` makes what the server says of `{from, until, now, asks}`. */
function valuesOf(kind, settings, current, answer) {
  const asked = [];
  globalThis.fetch = (path, { signal }) => {
    const query = Object.fromEntries(new URL(path, "http://test").searchParams);
    const question = { from: Number(query.from), until: Number(query.until), asks: JSON.parse(query.ask), session: query.session, candles: query.candles };
    const now = current.now;
    return new Promise((done, failed) => {
      signal.addEventListener("abort", () => failed(signal.reason));
      asked.push({ ...question, reply: () => done(new Response(JSON.stringify({ now, ...answer({ ...question, now }) }))), fail: () => failed(new Error("no")) });
    });
  };
  const it = { id: 1, kind, hidden: false, ...standardOf(kind) };
  it.settings = { ...it.settings, ...settings };
  const values = new Values(() => current, { list: [it] }, () => {});
  return { values, asked };
}
const settled = () => new Promise((done) => setTimeout(done, 20));

test("after going back no value from later stays, also if its candle was being asked for again", async () => {
  const [early, open] = [at("2024-02-14T14:00Z") - 4 * 3600, at("2024-02-14T14:00Z")].map((t) => t - 4 * 3600);
  const current = { symbol: "EUR_USD", decimals: 5, tf: "4h", candles: [[early], [open]], session: 1, now: at("2024-02-14T13:47Z") };
  const { values, asked } = valuesOf("sma", { length: 1 }, current, () => ({ times: [early, open], results: [[[1.09], [1.12]]] }));
  values.update();
  asked[0].reply();
  await settled();
  assert.deepEqual(values.row(1, open), [1.12]);
  current.now += 60;
  assert.equal(values.update(), false);
  assert.deepEqual(values.row(1, open), [1.12], "going forward it stays until the new one is here");
  current.now -= 120;
  assert.equal(values.update(), true);
  assert.equal(values.row(1, open), undefined);
  assert.deepEqual(values.row(1, early), [1.09], "what was over stays");
  // The answer about the later time comes only now.
  asked[1].reply();
  await settled();
  assert.equal(values.row(1, open), undefined);
  values.dispose();
});

test("going back inside a box asks again for what is left of it", async () => {
  const start = at("2024-02-14T13:30Z");
  const minutes = (count) => Array.from({ length: count }, (_, i) => [start + (i - 10) * 60]);
  const current = { symbol: "EUR_USD", decimals: 5, tf: "1m", candles: minutes(20), session: 1, now: start + 600 };
  // The server's box always ends at now, and the ninth minute made its high.
  const box = (now) => (now > start ? [[start, start, now - 60, now >= start + 600 ? 1.105 : 1.103, 1.1]] : []);
  const { values, asked } = valuesOf("timings", {}, current, ({ from, until, now, asks }) => ({
    times: [],
    results: asks.map(({ kind, zone }) => (kind === "hours" && zone === "America/New_York" && until >= start && from < now ? box(now) : [])),
  }));
  const reversal = () => values.boxes(1)[1].get(start);
  values.update();
  asked.at(-1).reply();
  await settled();
  assert.deepEqual(reversal(), [start, start, start + 540, 1.105, 1.1]);
  Object.assign(current, { candles: minutes(19), now: start + 540 });
  values.update();
  assert.equal(reversal(), undefined, "at once nothing from later");
  assert.equal(asked.length, 2, "and it's asked again");
  asked.at(-1).reply();
  await settled();
  assert.deepEqual(reversal(), [start, start, start + 480, 1.103, 1.1]);
  values.dispose();
});

test("another kind of candles has other values", async () => {
  const time = at("2024-02-14T12:00Z");
  const current = { symbol: "EUR_USD", decimals: 5, tf: "1m", candles: [[time]], averaged: false };
  const { values, asked } = valuesOf("sma", { length: 1 }, current, ({ candles }) => ({ times: [time], results: [[[candles === "heikin" ? 1.02 : 1.08]]] }));
  values.update();
  asked[0].reply();
  await settled();
  assert.deepEqual(values.row(1, time), [1.08]);
  current.averaged = true;
  values.update();
  assert.equal(values.row(1, time), undefined);
  asked[1].reply();
  await settled();
  assert.deepEqual(values.row(1, time), [1.02]);
  values.dispose();
});

test("a long playback drops the boxes and moments of candles that are gone, and no others", async () => {
  const start = at("2024-02-05T00:00Z");
  const page = (n) => Array.from({ length: 5000 }, (_, i) => [start + (n * 5000 + i) * 60]);
  const current = { symbol: "EUR_USD", decimals: 5, tf: "1m", candles: page(0), session: 1, now: start + 5000 * 60 };
  const HOUR = 3600;
  const { values, asked } = valuesOf("timings", {}, current, ({ from, until, asks }) => {
    const hours = [];
    for (let time = Math.ceil(from / HOUR) * HOUR; time <= until; time += HOUR) hours.push(time);
    return {
      times: Array.from({ length: (until - from) / 60 + 1 }, (_, i) => from + i * 60),
      results: asks.map(({ kind }) => (kind === "moment" ? hours : hours.map((time) => [time, time, Math.min(time + 1800, until), 1.2, 1.1]))),
    };
  });
  values.update();
  for (let n = 0; n < 12; n++) {
    await settled();
    assert.equal(asked.length, n + 1);
    asked[n].reply();
    await settled();
    [current.candles, current.now] = [page(n + 1), start + (n + 2) * 5000 * 60];
    values.update();
  }
  const [first, last] = [current.candles[0][0], current.candles.at(-1)[0]];
  for (const list of [...values.boxes(1).map((boxes) => [...boxes.keys()]), ...values.moments(1).map((times) => [...times])]) assert.ok(list.length < 450, `${list.length} are kept`);
  asked.at(-1).reply();
  await settled();
  const within = (list) => list.filter((time) => time >= first && time <= last).length;
  // 5000 minutes that begin at a whole hour have 84 of those.
  assert.equal(within([...values.boxes(1)[0].keys()]), 84);
  assert.equal(within([...values.moments(1)[3]]), 84);
});
