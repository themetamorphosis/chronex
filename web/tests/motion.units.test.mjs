// Step 21: the numbers of sliding and zooming, without a browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { eased, glide, SoftPrices, speedOf } = await source("chart/Motion.ts");
/** A mouse that moves this many pixels every 10 ms. */
const slide = (...steps) => steps.reduce((all, x) => [...all, { x: all.at(-1).x + x, time: all.at(-1).time + 10 }], [{ x: 0, time: 0 }]);

test("the speed when letting go is that of the last moment", () => {
  assert.equal(speedOf(slide(10, 10, 10), 30), 1);
  assert.equal(speedOf(slide(-10, -10), 20), -1);
  assert.equal(speedOf(slide(0, 0, 0, 10, 10, 10, 10, 10), 85), 1, "what came long before doesn't count");
  assert.equal(speedOf(slide(90, 90), 20), 1.9, "at most 1.9 pixels per millisecond");
  assert.equal(speedOf(slide(-90, -90), 20), -1.9);
});

test("holding still before letting go gives no speed", () => {
  assert.equal(speedOf(slide(10, 10), 71), 0);
  assert.equal(speedOf([], 5), 0);
  assert.equal(speedOf([{ x: 5, time: 1 }], 1), 0);
});

test("a glide goes as far and as long as in TradingView", () => {
  const end = (speed) => {
    let ms = 0;
    while (!glide(speed, ms).done) ms++;
    return { ms, distance: glide(speed, ms).distance };
  };
  const fast = end(1.9);
  assert.ok(Math.abs(fast.distance - 145) < 2, `${fast.distance} pixels`);
  assert.ok(fast.ms > 330 && fast.ms < 400, `${fast.ms} ms`);
  const usual = end(-0.83);
  assert.ok(Math.abs(usual.distance + 63) < 2, `${usual.distance} pixels`);
  assert.ok(usual.ms > 290 && usual.ms < 340, `${usual.ms} ms`);
  assert.equal(glide(1.9, 0).distance, 0, "it starts where it was let go");
});

test("a zoom is nearly there after a quarter of a second", () => {
  assert.equal(eased(100, 0), 100);
  assert.ok(eased(100, 250) < 0.5);
});

test("prices that fit the screen follow softly only while the user moves the chart", async () => {
  let frames = 0;
  globalThis.requestAnimationFrame = () => ++frames;
  const soft = new SoftPrices(() => {});
  const [first, second] = [{ minValue: 1, maxValue: 2 }, { minValue: 1.5, maxValue: 3 }];
  assert.deepEqual(soft.next(first), first);
  assert.deepEqual(soft.next(second), second, "at once");
  assert.equal(frames, 0);
  soft.on = true;
  // However long the chart stood still before.
  await new Promise((done) => setTimeout(done, 300));
  const between = soft.next(first);
  assert.ok(between.minValue > 1 && between.minValue < 1.5 && between.maxValue > 2 && between.maxValue < 3);
  assert.equal(frames, 1, "the chart is asked again");
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(soft.next(first), first, "exactly, in the end");
});
