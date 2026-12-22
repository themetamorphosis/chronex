// Which candles stay loaded, on a chart that only remembers what it was given. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { History } = await source("chart/History.ts");

const START = Date.parse("2024-02-05T00:00Z") / 1000;
const WIDTH = 1700;
const candle = (i) => [START + i * 60, 1.1, 1.1, 1.1, 1.1, 1];
globalThis.window ??= Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} });
globalThis.requestAnimationFrame = (then) => setTimeout(then, 0);
globalThis.cancelAnimationFrame = clearTimeout;
const settled = () => new Promise((done) => setTimeout(done, 20));

/** A replay of candles of one minute, on a chart where they are 4 pixels wide. */
async function replay(count) {
  let shown = [];
  let [position, spacing, moved] = [0, 4, () => {}];
  const drawn = [];
  const scale = {
    subscribeVisibleLogicalRangeChange: (then) => (moved = then),
    applyOptions: (options) => (spacing = options.barSpacing ?? spacing),
    options: () => ({ barSpacing: spacing }),
    scrollPosition: () => position,
    scrollToPosition: (to) => ((position = to), moved()),
    getVisibleLogicalRange: () => ({ from: shown.length - 1 + position - WIDTH / spacing, to: shown.length - 1 + position }),
    coordinateToLogical: () => null,
    width: () => WIDTH,
  };
  const chart = { timeScale: () => scale, subscribeCrosshairMove() {}, priceScale: () => ({ setAutoScale() {}, options: () => ({}) }) };
  const prices = {
    shape: (candles) => candles,
    show() {},
    replay() {},
    draw: (candles) => ((shown = candles), drawn.push(candles.length)),
    // Like the library: new candles come at the right, and what is on screen stays unless it follows.
    update: (candles, first, old, follow) => {
      shown = candles;
      if (!follow) position -= candles.length - old;
    },
  };
  const clock = {
    id: 1,
    now: START + count * 60,
    turn: (work) => work(),
    send: (work) => work("1.0"),
    set: ({ now }) => (clock.now = now),
    read: async () => {},
  };
  globalThis.fetch = async (path, how) => {
    const query = Object.fromEntries(new URL(path, "http://test").searchParams);
    const seen = (clock.now - START) / 60;
    if (how?.method === "POST") {
      const now = clock.now + JSON.parse(how.body).step.slice(0, -1) * 60;
      // With the one that was the last, as the server does it.
      const candles = Array.from({ length: (now - clock.now) / 60 + 1 }, (_, i) => candle(seen - 1 + i));
      return new Response(JSON.stringify({ now, candles, stopped: null }));
    }
    const until = query.before ? (query.before - START) / 60 : seen;
    const from = Math.max(until - query.limit, 0);
    return new Response(JSON.stringify({ candles: Array.from({ length: until - from }, (_, i) => candle(from + i)), more_before: from > 0, more_after: until < seen, now: clock.now }));
  };
  const events = { onPoint() {}, onMove() {}, onProblem: (problem) => assert.equal(problem, undefined) };
  const history = new History(chart, prices, { addEventListener() {}, removeEventListener() {} }, events, { time: null, offset: 5, spacing: 4 });
  await history.open({ symbol: { symbol: "EUR_USD" }, tf: "1m", clock });
  await settled();
  return { history, clock, drawn, scale, shown: () => shown, step: (step) => history.move(clock, { step }) };
}

test("a long playback keeps no more candles than scrolling does, and the newest stay where they are", async () => {
  const { step, shown, scale, clock, drawn } = await replay(30_000);
  const loads = drawn.length;
  let most = 0;
  for (let i = 0; i < 100; i++) {
    assert.ok(await step("400m"));
    most = Math.max(most, shown().length);
    assert.equal(shown().at(-1)[0] + 60, clock.now);
    assert.equal(scale.scrollPosition(), 5);
  }
  await settled();
  assert.ok(most <= 25_400, `${most} candles`);
  assert.ok(shown().every(([time], i, all) => !i || time === all[i - 1][0] + 60), "without a hole");
  assert.ok(drawn.length - loads <= 8, `${drawn.length - loads} times drawn as a whole`);
});

test("what the user looks at stays while a playback goes on, and older candles come back", async () => {
  const { step, shown, scale } = await replay(30_000);
  scale.scrollToPosition(-2000);
  await settled();
  const middle = () => shown()[Math.round((scale.getVisibleLogicalRange().from + scale.getVisibleLogicalRange().to) / 2)][0];
  const before = middle();
  for (let i = 0; i < 50; i++) await step("400m");
  await settled();
  assert.equal(middle(), before);
  scale.scrollToPosition(1000 - shown().length);
  await settled();
  assert.ok(shown()[0][0] < before - 5000 * 60 || shown()[0][0] === START, "older ones are loaded again");
});
