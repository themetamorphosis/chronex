// Step 15: indicators and session timings in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, JUNE, open, page, press, setInput, shows } from "./looks.mjs";
import { ask, at, back, forward, has, knowable, memory, openSession } from "./replay.mjs";
import { source } from "./source.mjs";

const { KINDS, standardOf } = await source("indicators/kinds.ts");
const { price } = await source("format.ts");

const make = (...kinds) => kinds.map((kind, i) => ({ id: i + 1, kind, hidden: false, ...standardOf(kind) }));
const lines = () => page.run(`[...document.querySelectorAll(".indicator-legend .line")].map((e) => e.innerText.replace(/\\s+/g, " ").trim())`);
const values = (tf, time, asks, session) =>
  ask(`/api/indicators?${new URLSearchParams({ symbol: "EUR_USD", tf, from: time, until: time, ask: JSON.stringify(asks), ...(session && { session }) })}`);
/** As the legend writes a number. */
const text = (value, digits = 5) => price(value, digits).replace("-", "\u2212");
/** The legend line of one indicator at one candle, from what the server says. */
async function expected(kind, tf, time, session) {
  const { settings } = standardOf(kind);
  const { results } = await values(tf, time, KINDS[kind].asks(settings), session);
  return [KINDS[kind].name(settings), ...results[0][0].filter((v) => v !== null).map((v) => text(v, KINDS[kind].pane?.digits))].join(" ");
}
const steady = async () => {
  let last;
  return until("a chart that stands still", async () => {
    const now = await page.chart();
    const still = now === last && now;
    last = now;
    return still;
  });
};
const inMenu = async (label) => press(`.indicator-legend .buttons [title="${label}"]`);

/** The middle of the candle that starts at this time, when the candle at `middle` is in the middle of the chart. */
async function placer(tf, middle, spacing) {
  const { candles } = await ask(`/api/candles?symbol=EUR_USD&tf=${tf}&before=${middle + 5 * 86400}&limit=2000`);
  const index = (time) => candles.findIndex(([start]) => start === time);
  const width = await page.run(`document.querySelector(".canvas canvas").getBoundingClientRect().width`);
  const left = 56 + (width - 1) / 2;
  return { x: (time) => left + (index(time) - index(middle)) * spacing, candles };
}

for (const [season, day, times] of [
  // Tokyo 08:00 to 14:00, London 07:00 and 08:00, New York 07:00 and 08:00, 08:30 to 09:45, London 15:00 to 17:00.
  ["winter", "2024-12-11", { asia: ["2024-12-10T23:00Z", "2024-12-11T04:45Z"], lines: ["07:00", "08:00", "12:00", "13:00"], reversal: ["13:30", "14:30"], close: ["15:00", "16:45"] }],
  ["summer", "2024-06-12", { asia: ["2024-06-11T23:00Z", "2024-06-12T04:45Z"], lines: ["06:00", "07:00", "11:00", "12:00"], reversal: ["12:30", "13:30"], close: ["14:00", "15:45"] }],
]) {
  test(`timings on a day in ${season}`, async () => {
    const middle = at(`${day}T10:00Z`);
    await open({ tf: "15m", place: { time: middle, offset: 0, spacing: 8 }, indicators: make("timings") }, "15m");
    assert.deepEqual(await lines(), ["FX SPEEDRUNNER - TIMINGS"]);
    await page.move(900, 19);
    await steady();
    const { x, candles } = await placer("15m", middle, 8);
    const { at: pixel, find } = await page.pixels();
    const LINE = "#d7d8d9";
    // Every column with that color just above the time axis, on this day: the four lines and nothing else.
    const from = Math.round(x(at(times.asia[0])));
    const found = [];
    for (let column = from; column < from + 700; column++) if (pixel(column, 1005) === LINE) found.push(column);
    const wanted = times.lines.map((time) => x(at(`${day}T${time}Z`)));
    assert.equal(found.length, 4, `${found}`);
    found.forEach((column, i) => assert.ok(Math.abs(column - wanted[i]) <= 1, `line ${i} at ${column}, not ${wanted[i]}`));
    // Each box goes from its first to its last candle, and no candle of it is higher or lower.
    const box = (name, color, [first, last]) => {
      const [left, right] = [x(at(first)), x(at(last))];
      const seen = find(color, { left: Math.round(left) - 8, top: 60, right: Math.round(right) + 9, bottom: 1000 });
      assert.ok(seen, `${name} is there`);
      assert.ok(Math.abs(seen.left - left) <= 1.5 && Math.abs(seen.right - right) <= 1.5, `${name}: ${seen.left} to ${seen.right}, not ${left} to ${right}`);
      return seen;
    };
    const full = ([first, last]) => [`${day}T${first}Z`, `${day}T${last}Z`];
    const seen = [box("Asia", "#b4b6bb", times.asia), box("reversal", "#e3eaea", full(times.reversal)), box("close", "#e3e8f4", full(times.close))];
    // The heights of the boxes are to each other as their prices are.
    const ranges = [times.asia, full(times.reversal), full(times.close)].map(([first, last]) => {
      const inside = candles.filter(([time]) => time >= at(first) && time <= at(last));
      return { high: Math.max(...inside.map((c) => c[2])), low: Math.min(...inside.map((c) => c[3])) };
    });
    const scale = (seen[2].bottom - seen[0].top) / (ranges[0].high - ranges[2].low);
    seen.forEach(({ top, bottom }, i) => {
      assert.ok(Math.abs(seen[0].top + (ranges[0].high - ranges[i].high) * scale - top) <= 3, `top of box ${i}`);
      assert.ok(Math.abs(seen[0].top + (ranges[0].high - ranges[i].low) * scale - bottom) <= 3, `bottom of box ${i}`);
    });
    assert.deepEqual(page.errors, []);
  });
}

test("the window: search, add, and all of them with the server's values", async () => {
  await open({ tf: "4h", place: JUNE }, "4h");
  assert.deepEqual(await lines(), []);
  const add = async (name) => {
    await press('[title="Indicators"]');
    await until("the window", () => has(".indicator-window"));
    await page.type(name);
    await until("one result", async () => (await page.run(`document.querySelectorAll(".indicator-window .list button").length`)) === 1);
    await press(".indicator-window .list button");
    await page.key("Escape");
    assert.ok(!(await has(".indicator-window")));
  };
  for (const name of ["exponential", "simple", "boll", "previous", "rsi", "macd", "true range"]) await add(name);
  const kinds = ["ema", "sma", "bollinger", "previous", "rsi", "macd", "atr"];
  for (const x of [400, 1200]) {
    await page.move(x, 300);
    const { place } = await memory();
    assert.ok(place);
    const shown = (await page.text(".legend")).match(/O([\d.]+) H([\d.]+) L([\d.]+) C([\d.]+)/).slice(1).join();
    const { candles } = await ask(`/api/candles?symbol=EUR_USD&tf=4h&before=${JUNE.time + 90 * 86400}&limit=2000`);
    const candle = candles.find((c) => c.slice(1, 5).map((p) => price(p, 5)).join() === shown);
    const wanted = await Promise.all(kinds.map((kind) => expected(kind, "4h", candle[0])));
    await until("the values", async () => (await lines()).every((line) => line.includes(" ")) && (await lines()).join("|") === wanted.join("|")).catch(async () => assert.deepEqual(await lines(), wanted));
  }
  assert.deepEqual((await memory()).indicators.map((it) => it.kind), kinds);
  await press('[title="Indicators"]');
  await page.type("nothing like this");
  assert.match(await page.text(".indicator-window .list"), /No indicator/);
  assert.deepEqual(page.errors, []);
});

test("hide, settings and remove", async () => {
  await open({ tf: "15m", place: JUNE }, "15m");
  const empty = await steady();
  await press('[title="Indicators"]');
  await press(".indicator-window .list button", "FX SPEEDRUNNER");
  await page.key("Escape");
  await page.move(900, 19);
  await until("the timings", async () => (await page.chart()) !== empty);
  const full = await steady();
  await inMenu("Hide");
  assert.equal(await page.run(`getComputedStyle(document.querySelector(".indicator-legend .hidden .buttons button")).visibility`), "visible");
  await inMenu("Show");
  await until("them again", async () => (await page.chart()) === full);

  await inMenu("Settings");
  await setInput("Asian range (Tokyo time): Session Time to", "9:30");
  assert.equal((await memory()).indicators[0].settings.asiaEnd, "09:30");
  await setInput("Asian range (Tokyo time): Session Time to", "9:75");
  assert.equal((await memory()).indicators[0].settings.asiaEnd, "09:30");
  await press(".indicator-settings footer button", "Cancel");
  assert.equal((await memory()).indicators[0].settings.asiaEnd, "14:00");
  await until("the old box", async () => (await page.chart()) === full);

  await inMenu("Settings");
  await press('.indicator-settings [aria-label="New York reversal (New York time): Show Box"]');
  await press('.indicator-settings [role="tab"]', "Style");
  await press(".indicator-settings label", "Lines");
  await press('.indicator-settings [role="tab"]', "Visibility");
  // Only where timings mean something.
  assert.equal(await page.run(`document.querySelectorAll(".indicator-settings .field").length`), 2);
  await setInput("Minutes to", "30");
  await press(".indicator-settings footer button", "Ok");
  const changed = await until("another picture", async () => { const now = await steady(); return now !== full && now; });
  await page.reload();
  await shows("15m");
  await until("the same after a reload", async () => (await page.chart()) === changed);
  const [saved] = (await memory()).indicators;
  assert.deepEqual([saved.settings.reversalBox, saved.settings.lines, saved.visible.minutes.to], [false, false, 30]);
  await inMenu("Settings");
  await press(".indicator-settings footer button", "Defaults");
  await press(".indicator-settings footer button", "Ok");
  await page.move(900, 19);
  await until("the standard look", async () => (await page.chart()) === full);
  await inMenu("Remove");
  await until("an empty chart", async () => (await page.chart()) === empty);
  assert.deepEqual((await memory()).indicators, []);
  assert.deepEqual(page.errors, []);
});

test("panes: made higher by hand, remembered, and gone with their indicator", async () => {
  await open({ tf: "4h", place: JUNE }, "4h");
  const empty = await steady();
  await open({ tf: "4h", place: JUNE, indicators: make("rsi", "macd") }, "4h");
  const tops = () => page.run(`[...document.querySelectorAll(".indicator-legend .line")].map((e) => Math.round(e.getBoundingClientRect().top))`);
  const before = await until("two panes", async () => { const list = await tops(); return list.length === 2 && list[0] > 400 && list; });
  // The border above RSI is just above its name.
  await page.dragDown(900, before[0] - 5, before[0] - 105);
  const after = await until("a higher pane", async () => { const list = await tops(); return Math.abs(before[0] - 100 - list[0]) <= 3 && list; });
  assert.ok(Math.abs(after[1] - before[1]) <= 2, "the other one stays");
  await page.move(900, 19);
  const picture = await steady();
  await page.reload();
  await shows("4h");
  await until("the same heights", async () => (await page.chart()) === picture);
  await inMenu("Remove");
  await until("one pane", async () => (await lines()).length === 1);
  await inMenu("Remove");
  await page.move(900, 19);
  await until("the chart as it was", async () => (await page.chart()) === empty);
  assert.deepEqual(page.errors, []);
});

test("while replaying, nothing from after the replay time, and stepping gives what loading gives", async () => {
  const kinds = ["timings", "ema", "vwap", "previous", "rsi", "macd", "atr"];
  // 08:37 in New York: inside the reversal, and in the middle of a 15m candle.
  const start = at("2024-06-12T12:37Z");
  const made = await openSession("EUR_USD", start, { tf: "15m", indicators: make(...kinds), place: { time: null, offset: 20, spacing: 8 } }, open);
  const log = await page.record();
  const here = async () => {
    const { now } = await ask(`/api/sessions/${made.id}`);
    const { candles } = await ask(`/api/sessions/${made.id}/candles?tf=15m&limit=1`);
    const wanted = [KINDS.timings.name(), ...(await Promise.all(kinds.slice(1).map((kind) => expected(kind, "15m", candles[0][0], made.id))))];
    await until("the values of now", async () => (await lines()).join("|") === wanted.join("|")).catch(async () => assert.deepEqual(await lines(), wanted));
    return now;
  };
  await page.move(900, 19);
  await here();
  const nows = [];
  for (const step of [forward, forward, forward, back, forward, back, back, back]) {
    await step();
    nows.push(await here());
  }
  assert.ok(nows[2] > nows[1] && nows[3] < nows[2] && nows[7] < start, `${nows}`);
  const stepped = await steady();
  await page.reload();
  await shows("15m");
  await here();
  await until("the same as after loading everything", async () => (await page.chart()) === stepped);

  await until("all answers", () => log.every((e) => e.done !== undefined));
  page.stopRecording();
  const asked = log.filter((e) => e.url.includes("/api/indicators"));
  assert.ok(asked.length >= 4, `${asked.length} questions`);
  for (const { url, answer } of asked) {
    assert.ok(url.includes(`session=${made.id}`), url);
    const { times, now, results } = await answer;
    assert.ok(now <= nows[2] && times.every((time) => time < now), `${times.at(-1)} is after ${now}`);
    for (const list of results) for (const it of list) if (typeof it === "number") assert.ok(it < now);
  }
  assert.deepEqual(page.errors, []);
});

test("moving on before the answers are there: no number of any answer is from later", async () => {
  const kinds = ["timings", "ema", "vwap", "previous", "rsi", "macd", "atr"];
  const start = at("2024-06-12T12:37Z");
  const made = await openSession("EUR_USD", start, { tf: "15m", indicators: make(...kinds), place: { time: null, offset: 20, spacing: 8 } }, open);
  const log = await page.record();
  // As fast as the keys come, without looking at anything in between.
  for (const step of [forward, forward, back, forward, forward, back, back, back, forward, back, back, forward]) await step();
  const { now } = await until("the end of the moves", async () => {
    const before = await ask(`/api/sessions/${made.id}`);
    await new Promise((done) => setTimeout(done, 400));
    const after = await ask(`/api/sessions/${made.id}`);
    return before.now === after.now && after;
  });
  await page.move(900, 19);
  const { candles } = await ask(`/api/sessions/${made.id}/candles?tf=15m&limit=1`);
  const wanted = [KINDS.timings.name(), ...(await Promise.all(kinds.slice(1).map((kind) => expected(kind, "15m", candles[0][0], made.id))))];
  await until("the values of now", async () => (await lines()).join("|") === wanted.join("|")).catch(async () => assert.deepEqual(await lines(), wanted));
  await until("all answers", () => log.every((e) => e.done !== undefined));
  page.stopRecording();

  const fits = await knowable("EUR_USD", now + 86400);
  const others = new Map();
  let [checked, boxes] = [0, 0];
  for (const { url, answer } of log.filter((e) => e.url.includes("/api/indicators"))) {
    const found = await answer?.catch(() => undefined);
    // Given up on by the page.
    if (!found) continue;
    // Every number is the one that a session gets that never was any later.
    if (!others.has(found.now)) {
      const body = JSON.stringify({ name: "Never later", symbol: "EUR_USD", start: found.now });
      others.set(found.now, (await (await fetch(`${app.url}/api/sessions`, { method: "POST", headers: { "content-type": "application/json" }, body })).json()).id);
    }
    const query = new URL(url).searchParams;
    query.set("session", others.get(found.now));
    assert.deepEqual(await ask(`/api/indicators?${query}`), found);
    assert.ok(found.times.every((time) => time < found.now));
    const asks = JSON.parse(query.get("ask"));
    asks.forEach(({ kind }, i) => {
      if (kind !== "hours") return;
      const [first, last, high, low] = (found.results[i].at(-1) ?? []).slice(1);
      if (first === undefined) return;
      assert.ok(last < found.now);
      // Worked out from the minutes, so also right if every session were wrong.
      const { minutes } = fits;
      const end = Math.min(found.now, last + 900);
      const inside = minutes.filter(([time]) => time >= first && time + 60 <= end);
      const [top, bottom] = [Math.max(...inside.map((m) => m[2])), Math.min(...inside.map((m) => m[3]))];
      assert.ok(Math.abs(top - high) < 1e-9 && Math.abs(bottom - low) < 1e-9, `at ${found.now}: ${high} to ${low}, not ${top} to ${bottom}`);
      boxes++;
    });
    checked++;
  }
  assert.ok(checked >= 3 && boxes >= 3, `${checked} answers, ${boxes} boxes`);
  assert.deepEqual(page.errors, []);
});
