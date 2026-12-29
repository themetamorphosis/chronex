// Step 12: where a point is among the candles, undoing, and saving. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { numberAt, startAt } = await source("drawings/calendar.ts");
const { exactly, Places } = await source("drawings/places.ts");
const { Book } = await source("drawings/Book.ts");
const { clip, direction, distance } = await source("drawings/geometry.ts");
const { momentOf, within } = await source("drawings/moment.ts");
const { FAVORITES, optionsOf } = await source("drawings/options.ts");
const { inkOf, STANDARD } = await source("drawings/model.ts");

const at = (text) => Date.parse(text) / 1000;
const iso = (time) => new Date(time * 1000).toISOString().slice(0, 16);
const TFS = ["1m", "7m", "15m", "45m", "1h", "4h", "D", "W", "1M", "3M", "12M"];
const settle = () => new Promise((done) => setTimeout(done, 5));

test("the calendar skips weekends, and for gold the hour in which it is closed", () => {
  const next = (time, tf, symbol = "EUR_USD") => iso(startAt(numberAt(at(time), tf, symbol) + 1, tf, symbol));
  assert.equal(next("2024-06-14T17:00Z", "4h"), "2024-06-16T21:00", "Friday to Sunday");
  assert.equal(next("2024-03-08T18:00Z", "4h"), "2024-03-10T21:00", "New York changes its clocks in between");
  assert.equal(next("2024-06-13T21:00Z", "D"), "2024-06-16T21:00");
  assert.equal(next("2024-06-12T20:45Z", "15m"), "2024-06-12T21:00");
  assert.equal(next("2024-06-12T20:45Z", "15m", "XAU_USD"), "2024-06-12T22:00");
  assert.equal(next("2024-06-14T20:45Z", "15m", "XAU_USD"), "2024-06-16T22:00");
  assert.equal(next("2024-06-09T21:00Z", "W"), "2024-06-16T21:00");
  assert.equal(next("2024-11-30T22:00Z", "1M"), "2024-12-31T22:00");
});

test("every candle number leads to its own start and back", () => {
  for (const symbol of ["EUR_USD", "XAU_USD"])
    for (const tf of TFS)
      for (const day of ["2024-03-07T12:00Z", "2024-10-31T12:00Z", "2025-12-31T12:00Z"]) {
        const first = numberAt(at(day), tf, symbol);
        let before = 0;
        for (let n = first; n < first + 300; n++) {
          const start = startAt(n, tf, symbol);
          assert.ok(start > before, `${symbol} ${tf} ${iso(start)} comes after ${iso(before)}`);
          assert.equal(numberAt(start, tf, symbol), n, `${symbol} ${tf} ${iso(start)}`);
          before = start;
        }
      }
});

/** 4h candles from Monday 3 June 2024 on, without the ones in `missing`. */
function candles(count, missing = [], tf = "4h") {
  const first = numberAt(at("2024-06-03T01:00Z"), tf, "EUR_USD");
  const all = Array.from({ length: count + missing.length }, (_, i) => startAt(first + i, tf, "EUR_USD"));
  return all.filter((_, i) => !missing.includes(i)).map((time) => [time, 1, 1, 1, 1, 1]);
}
const count = (list) => async (_, times) => times.map((time) => list.filter(([start]) => start <= time).length);

test("a point stays with its candle, also in a weekend and right of the newest", () => {
  const all = candles(60);
  const places = new Places(() => ({ symbol: "EUR_USD", tf: "4h", candles: all, newest: all[59][0] }), count(all), () => {});
  for (const i of [0, 7, 29, 30, 59]) {
    assert.equal(places.placeOf(all[i][0]), i);
    assert.equal(places.placeOf(all[i][0] + 3 * 3600), i, "anywhere inside the candle");
    assert.equal(places.timeAt(i), all[i][0]);
  }
  const weekend = places.placeOf(at("2024-06-08T21:00Z"));
  assert.ok(weekend % 1 > 0.4 && weekend % 1 < 0.6, `${weekend} is halfway Friday and Sunday`);
  assert.equal(places.timeAt(weekend), at("2024-06-08T21:00Z"));
  for (const place of [60, 65, 200]) assert.equal(places.placeOf(places.timeAt(place)), place);
  // The same moment is as far away on another timeframe: ten candles of 4h are 160 of 15m.
  const short = candles(16 * 60, [], "15m");
  const finer = new Places(() => ({ symbol: "EUR_USD", tf: "15m", candles: short, newest: short.at(-1)[0] }), count(short), () => {});
  assert.equal(short.at(-1)[0], all[59][0] + 15 * 900, "both end together");
  assert.equal(finer.placeOf(places.timeAt(69)), short.length - 1 + 9 * 16 + 1);
});

test("what isn't loaded is counted by the server, also after more is loaded or dropped", async () => {
  const all = candles(400, [50, 51, 52, 53, 54, 55, 220]);
  let part = all.slice(200, 300);
  let asked = 0;
  const places = new Places(() => ({ symbol: "EUR_USD", tf: "4h", candles: part, newest: all.at(-1)[0] }), (...a) => (asked++, count(all)(...a)), () => {});
  const right = (what) => {
    for (const i of [3, 60, 199, 250, 330, 399]) assert.equal(places.placeOf(all[i][0]), i - all.indexOf(part[0]), `${what}, candle ${i}`);
    assert.equal(places.placeOf(startAt(numberAt(all.at(-1)[0], "4h", "EUR_USD") + 5, "4h", "EUR_USD")), 404 - all.indexOf(part[0]), `${what}, later than all`);
  };
  places.placeOf(all[3][0]);
  assert.equal(places.placeOf(all[3][0]), 3 - 200 - 6, "by the calendar until the answer is here");
  [60, 199, 330, 399].forEach((i) => places.placeOf(all[i][0]));
  await settle();
  assert.equal(asked, 1, "all in one question");
  right("counted");
  part = all.slice(100, 300);
  right("more loaded");
  part = all.slice(100, 240);
  right("some dropped");
  assert.equal(asked, 1);
});

test("moving by some candles keeps the moment inside a candle", () => {
  const all = candles(60);
  const places = new Places(() => ({ symbol: "EUR_USD", tf: "4h", candles: all, newest: all[59][0] }), count(all), () => {});
  const time = all[10][0] + 77 * 60;
  assert.equal(places.shift(time, 0), time);
  assert.equal(places.shift(time, 30), all[40][0] + 77 * 60);
  assert.equal(places.shift(places.shift(time, 80), -80), time, "to the right of the newest and back");
});

const drawing = (id, order = 1, price = 1) => ({ id, tool: "trend-line", points: [{ time: 60, price }, { time: 120, price }], style: STANDARD, locked: false, order });
function server(start = []) {
  const kept = new Map(start.map((d) => [d.id, d]));
  const it = { kept, calls: 0, open: 0, broken: false };
  const slow = async (change) => {
    assert.equal(++it.open, 1, "never two at once");
    it.calls++;
    await settle();
    it.open--;
    if (it.broken) throw new Error("Can't reach the server.");
    const done = change();
    if (it.lost) throw new Error("Can't reach the server.");
    return done;
  };
  it.load = () => slow(() => [...kept.values()]);
  it.save = (list) => slow(() => list.forEach((d) => kept.set(d.id, d)));
  it.remove = (ids) => slow(() => ids.forEach((id) => kept.delete(id)));
  return it;
}
const state = (book) => structuredClone(book.list);
const rest = async (s) => {
  for (let calls = -1; calls !== s.calls || s.open; ) {
    calls = s.calls;
    await new Promise((done) => setTimeout(done, 15));
  }
};

test("undo and redo 200 mixed actions, and the server ends with the same", async () => {
  const kept = server([drawing("old", 1)]);
  const book = new Book(kept, () => {});
  await rest(kept);
  const states = [state(book)];
  let seed = 12;
  const random = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 200; i++) {
    const { list } = book;
    const before = list[random(list.length || 1)];
    const kind = before ? random(6) : 0;
    if (kind < 2) book.do([{ after: drawing(`new-${i}`, i + 2) }]);
    if (kind === 2) book.do([{ before, after: { ...before, points: before.points.map((p) => ({ ...p, price: p.price + 1 })) } }]);
    if (kind === 3) book.do([{ before, after: { ...before, style: { ...before.style, width: 1 + random(4) }, locked: !before.locked } }]);
    if (kind === 4) book.do([{ before }]);
    if (kind === 5) random(10) ? book.do([{ before, after: { ...before, order: i + 2 } }]) : book.do(list.map((before) => ({ before })));
    states.push(state(book));
    if (i % 40 === 0) await rest(kept);
  }
  for (let i = 199; i >= 0; i--) (book.undo(), assert.deepEqual(state(book), states[i], `undo to ${i}`));
  assert.ok(!book.canUndo);
  book.undo();
  for (let i = 1; i <= 200; i++) (book.redo(), assert.deepEqual(state(book), states[i], `redo to ${i}`));
  assert.ok(!book.canRedo);
  for (let i = 0; i < 90; i++) book.undo();
  await rest(kept);
  assert.deepEqual([...kept.kept.values()].sort((a, b) => a.order - b.order), states[110]);
  book.do([{ after: drawing("other", 999) }]);
  assert.ok(!book.canRedo, "a new action ends redo");
});

test("a minute that becomes known later is there after undo and redo, and is no action", async () => {
  const kept = server();
  const book = new Book(kept, () => {});
  await rest(kept);
  const made = drawing("a");
  book.do([{ after: made }]);
  book.do([{ before: made, after: { ...made, style: { ...made.style, width: 3 } } }]);
  book.refine(made.points[0], 77);
  const times = () => book.list.map((d) => d.points.map((p) => p.time));
  assert.deepEqual(times(), [[77, 120]]);
  book.undo();
  assert.deepEqual([times(), book.list[0].style.width], [[[77, 120]], 1]);
  book.undo();
  assert.deepEqual(times(), []);
  book.redo();
  book.redo();
  assert.deepEqual([times(), book.list[0].style.width, book.canRedo], [[[77, 120]], 3, false]);
  await rest(kept);
  assert.deepEqual(kept.kept.get("a"), book.list[0]);
});

test("nothing is lost while the server can't be reached", async () => {
  const kept = server([drawing("old"), drawing("gone")]);
  let problem;
  const book = new Book(kept, (text) => (problem = text));
  await rest(kept);
  kept.broken = true;
  book.do([{ after: drawing("new", 5) }]);
  book.do([{ before: book.get("gone") }]);
  await rest(kept);
  assert.equal(problem, "Can't reach the server. Your drawings aren't saved yet.");
  assert.deepEqual([...kept.kept.keys()], ["old", "gone"]);
  kept.broken = false;
  await new Promise((done) => setTimeout(done, 2100));
  await rest(kept);
  assert.deepEqual([...kept.kept.keys()], ["old", "new"]);
  assert.equal(problem, undefined);

  // Nothing was drawn, so nothing is unsaved.
  const gone = server([drawing("old")]);
  gone.broken = true;
  const late = new Book(gone, (text) => (problem = text));
  await rest(gone);
  assert.equal(problem, "Can't reach the server. Your drawings aren't loaded yet.");
  gone.broken = false;
  await new Promise((done) => setTimeout(done, 2100));
  await rest(gone);
  assert.deepEqual([late.list.length, problem], [1, undefined]);
});

test("a change whose answer got lost is made sure of, also when it was undone meanwhile", async () => {
  const kept = server([drawing("old")]);
  const book = new Book(kept, () => {});
  await rest(kept);
  const reach = async (lost, act, expected, what) => {
    kept.lost = lost;
    act();
    await rest(kept);
    assert.deepEqual([...kept.kept.keys()].sort(), expected, what);
  };
  await reach(true, () => book.do([{ after: drawing("new", 5) }]), ["new", "old"], "saved, but nobody knows");
  await reach(false, () => book.undo(), ["old"], "taken back");
  await reach(true, () => book.do([{ before: book.get("old") }]), [], "deleted, but nobody knows");
  await reach(false, () => book.undo(), ["old"], "put back");
});

test("the minute of a close is the one that was the last when it was drawn", async () => {
  const start = at("2024-02-14T12:00Z");
  const minutes = Array.from({ length: 240 }, (_, i) => [start + i * 60, 1.09, 1.1 + (i === 180) * 0.01, 1.08, i === 106 ? 1.1 : 1.095, 1]);
  const asked = [];
  // By now the replay is at 15:30.
  globalThis.fetch = async (path) => {
    const query = Object.fromEntries(new URL(path, "http://test").searchParams);
    asked.push(path);
    const until = Math.min(Number(query.before), start + 210 * 60);
    return new Response(JSON.stringify({ candles: minutes.filter(([time]) => time < until).slice(-Number(query.limit)), now: start + 210 * 60 }));
  };
  const snap = { symbol: "EUR_USD", tf: "4h", session: 3, now: at("2024-02-14T13:47Z"), start };
  assert.equal(iso(await momentOf({ ...snap, part: "close" }, 1.1)), "2024-02-14T13:46");
  assert.equal(iso(await momentOf({ ...snap, part: "high" }, 1.1)), "2024-02-14T12:00");
  assert.equal(iso(await momentOf({ ...snap, part: "high", now: start + 200 * 60 }, 1.11)), "2024-02-14T15:00");
  assert.equal(await momentOf({ ...snap, part: "high" }, 1.11), start, "a price that wasn't there yet is in no minute");
  assert.equal(await momentOf({ ...snap, part: "close" }, 1.2), start);
  assert.ok(asked.length && asked.every((path) => path.startsWith("/api/sessions/3/")), "in its own session");
});

test("a moment in the weekend is at the same place, whatever is loaded", async () => {
  const minute = (text) => [at(text), 1, 1, 1, 1, 1];
  const all = [minute("2024-02-16T21:58Z"), minute("2024-02-16T21:59Z"), minute("2024-02-18T22:00Z"), minute("2024-02-18T22:01Z")];
  const [saturday, night] = [at("2024-02-17T22:00Z"), at("2024-02-18T10:00Z")];
  const server = async ({ tf }, times) => {
    const counts = times.map((time) => all.filter(([start]) => start <= time).length);
    return exactly(counts, counts.map((n) => [all[n - 1]?.[0] ?? null, all[n]?.[0] ?? null]), tf, times);
  };
  const placed = async (candles, time) => {
    const places = new Places(() => ({ symbol: "EUR_USD", tf: "1m", candles, newest: all[3][0] }), server, () => {});
    places.placeOf(time);
    await settle();
    return places.placeOf(time) + all.indexOf(candles[0]);
  };
  for (const time of [saturday, night]) {
    const loaded = await placed(all, time);
    assert.ok(loaded > 1 && loaded < 2);
    assert.equal(await placed(all.slice(2), time), loaded, "only what comes after it is loaded");
    assert.equal(await placed(all.slice(0, 2), time), loaded, "only what comes before it is loaded");
  }
  assert.equal(await placed(all, saturday), 1.5);
});

test("lines on screen: how far, which part, and 45 degrees", () => {
  const p = (x, y) => ({ x, y });
  assert.equal(distance(p(5, 3), [p(0, 0), p(10, 0)]), 3);
  assert.equal(distance(p(-3, 4), [p(0, 0), p(10, 0)]), 5, "beyond the end");
  assert.equal(distance(p(3, 4), [p(0, 0), p(0, 0)]), 5, "a line without length");
  assert.deepEqual(clip([p(-1e9, 50), p(1e9, 50)], 100, 100, 0), [p(0, 50), p(100, 50)]);
  assert.equal(clip([p(-50, 200), p(150, 200)], 100, 100, 0), undefined);
  assert.equal(clip([p(-100, 10), p(10, -100)], 100, 100, 0), undefined, "past a corner");
  assert.deepEqual([p(50, 2), p(50, 45), p(3, -50), p(-50, 40)].map((to) => direction(p(0, 0), to)), [[1, 0], [1, 1], [0, -1], [-1, 1]]);
});

test("the minute of a high or low, damaged options, and a color for each background", () => {
  const minutes = [[60, 2, 5, 1, 3], [120, 3, 6, 2, 4], [180, 4, 6, 1, 5]];
  assert.deepEqual(["open", "high", "low", "close"].map((part) => within(minutes, part, { high: 6, low: 1 }[part])[0]), [60, 120, 60, 180]);
  assert.equal(within(minutes, "high", 7), undefined);
  const standard = { magnet: true, strength: "weak", keep: false, lockAll: false, hideAll: false, styles: {}, templates: [], favorites: FAVORITES, bar: true, barAt: undefined };
  assert.deepEqual(optionsOf(undefined), standard);
  const damaged = { magnet: 0, strength: "huge", keep: "yes", styles: { "trend-line": { color: "red", width: 1, dash: "solid" }, nothing: STANDARD } };
  assert.deepEqual(optionsOf(damaged), standard);
  assert.deepEqual([inkOf(STANDARD, "#f4f4f4"), inkOf(STANDARD, "#000000"), inkOf({ ...STANDARD, color: "#e6474e" }, "#000000")], ["#464646", "#b8b8b8", "#e6474e"]);
});

test("a stale edit can keep the other window's rename without undo bringing back the old name", async () => {
  const original = drawing("shared");
  const kept = server([original]);
  const book = new Book(kept, () => {});
  await rest(kept);
  const renamed = { ...original, style: { ...original.style, name: "Renamed" } };
  kept.kept.set(original.id, renamed);
  let asked = 0;
  const previous = globalThis.window;
  globalThis.window = { confirm: () => { asked++; return false; } };
  try {
    kept.save = async (_, base) => {
      assert.deepEqual(base.shared, original);
      throw Object.assign(new Error("Conflict"), { status: 412 });
    };
    book.do([{ before: original, after: { ...original, locked: true } }]);
    await rest(kept);
    assert.equal(asked, 1);
    assert.deepEqual(book.list, [renamed]);
    assert.equal(book.canUndo, false);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
