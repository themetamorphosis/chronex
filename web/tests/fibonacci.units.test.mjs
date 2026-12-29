// Step 14, group 2: the level prices of a Fibonacci, and what may be saved. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { levelPrice, fibRetracement, fibExtension, LEVELS } = await source("drawings/tools/fibonacci.ts");
const { textTool, noteTool } = await source("drawings/tools/text.ts");
const { isStyle, STANDARD } = await source("drawings/model.ts");
const { optionsOf } = await source("drawings/options.ts");
const { standardOf } = await source("drawings/tools/index.ts");

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
/** A screen on which a price of 1.00000 is at 1000 pixels and each pip is one higher up. */
const view = { y: (price) => 1000 - (price - 1) * 10000, text: (price) => price.toFixed(5), ink: "#464646", open: false };
const shapes = (tool, prices, style = standardOf(tool.name), more = {}) => {
  const points = prices.map((price, i) => ({ time: i, price }));
  return tool.shapes(points.map((p, i) => ({ x: 100 * (i + 1), y: view.y(p.price) })), { points, style }, { ...view, ...more });
};

test("retracement levels worked out by hand: 0 is at the second point, 1 at the first", () => {
  // A rise from 1.0800 to 1.0900, 100 pips. 61.8% back from the top is 61.8 pips below 1.0900.
  for (const [value, price] of [[0, 1.09], [0.236, 1.08764], [0.382, 1.08618], [0.5, 1.085], [0.618, 1.08382], [0.786, 1.08214], [1, 1.08], [1.618, 1.07382], [4.236, 1.04764]])
    near(levelPrice([1.08, 1.09], value), price);
  // A fall counts the other way round.
  near(levelPrice([1.09, 1.08], 0.618), 1.08618);
});

test("extension levels worked out by hand: the first move, from the third point", () => {
  // Up 100 pips, back to 1.0850: 1.618 of the move above that is 1.10118.
  near(levelPrice([1.08, 1.09, 1.085], 0), 1.085);
  near(levelPrice([1.08, 1.09, 1.085], 1), 1.095);
  near(levelPrice([1.08, 1.09, 1.085], 1.618), 1.10118);
  near(levelPrice([2400, 2350, 2380], 0.618), 2349.1);
});

test("reversal flips the retracement anchors and projects extensions in the opposite direction", () => {
  near(levelPrice([100, 400], 0.25, { reverse: true }), 175);
  near(levelPrice([100, 400, 500], 0.5, { reverse: true }), 350);
  near(levelPrice([100, 400], 0.5, { fibLog: true }), 200);
  near(levelPrice([100, 400, 500], 0.5, { reverse: true, fibLog: true }), 250);
});

test("what is drawn: a line, a price and a shade for each level that is on", () => {
  const drawn = shapes(fibRetracement, [1.08, 1.09]);
  assert.deepEqual(
    drawn.texts.map((t) => t.lines[0]),
    ["4.236(1.04764)", "3.618(1.05382)", "2.618(1.06382)", "1.618(1.07382)", "1(1.08000)", "0.786(1.08214)", "0.618(1.08382)", "0.5(1.08500)", "0.382(1.08618)", "0.236(1.08764)", "0(1.09000)"].sort((a, b) => parseFloat(a) - parseFloat(b)),
  );
  assert.equal(drawn.lines.length, 12, "the dashed line and eleven levels");
  assert.equal(drawn.boxes.length, 10);
  assert.deepEqual([drawn.lines[1][0].x, drawn.lines[1][1].x, drawn.lines[1][0].y], [100, 200, view.y(1.09)]);
  const own = { ...standardOf("fib-retracement"), levels: [{ value: 0.71, color: "#123456", on: true }, { value: 0.5, color: "#000000", on: false }] };
  assert.deepEqual(shapes(fibRetracement, [1.08, 1.09], own).texts.map((t) => [t.lines[0], t.color]), [["0.71(1.08290)", "#123456"]]);
  const extension = shapes(fibExtension, [1.08, 1.09, 1.085]);
  assert.equal(extension.lines.length, 13, "two dashed lines and eleven levels");
  assert.ok(extension.texts.some((t) => t.lines[0] === "1.618(1.10118)"));
});

test("text is always there, a note only shows its words when looked at", () => {
  const style = { ...standardOf("note"), text: "first\nsecond" };
  assert.deepEqual(shapes(noteTool, [1.08], style).texts, []);
  assert.deepEqual(shapes(noteTool, [1.08], style, { open: true }).texts[0].lines, ["first", "second"]);
  assert.deepEqual(shapes(textTool, [1.08], { ...standardOf("text"), text: "hi" }).texts[0].lines, ["hi"]);
  assert.deepEqual(shapes(textTool, [1.08]).texts[0].lines, ["Add text"], "an empty one can be seen");
});

test("damaged levels and words are never taken for a style", () => {
  const ok = (more) => isStyle({ ...STANDARD, ...more });
  assert.ok(ok({ levels: LEVELS, text: "", size: 14 }));
  for (const levels of [[], "0.5", [{ value: "1", color: "#000000", on: true }], [{ value: 101, color: "#000000", on: true }], [{ value: 1, color: "auto", on: true }], [{ value: 1, color: "#000000" }], Array(25).fill(LEVELS[0])])
    assert.ok(!ok({ levels }), JSON.stringify(levels).slice(0, 60));
  assert.ok(!ok({ text: 5 }) && !ok({ text: "x".repeat(1001) }) && !ok({ size: 4 }) && !ok({ size: "14" + "x" }));
  const saved = { "fib-retracement": { ...STANDARD, levels: [] }, text: { ...STANDARD, size: 20 } };
  assert.deepEqual(Object.keys(optionsOf({ styles: saved }).styles), ["text"]);
});
