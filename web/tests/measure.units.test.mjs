// Step 14, group 3: what measuring and the two ranges say. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { priceSpan, timeSpan } = await source("drawings/tools/spans.ts");
const { priceRange, dateRange } = await source("drawings/tools/ranges.ts");
const { measure, zoomIn } = await source("drawings/tools/passing.ts");
const { GROUPS, toolOf, TOOLS } = await source("drawings/tools/index.ts");

/** Four-hour candles, one a place. */
const market = (decimals = 5) => ({ decimals, placeOf: (time) => time / 14400 });
const at = (time, price) => ({ time, price });

test("price, %, pips, candles and time worked out by hand", () => {
  // 1.0800 to 1.0850 is 50 pips, 0.46% of 1.0800.
  assert.equal(priceSpan(at(0, 1.08), at(0, 1.085), market()), "0.00500 (0.46%) 50.0");
  // Gold, 2400 down to 2388: 12 dollars, half a percent, 120 pips of 0.10.
  assert.equal(priceSpan(at(0, 2400), at(0, 2388), market(2)), "\u221212.00 (\u22120.50%) \u2212120.0");
  assert.equal(timeSpan(at(0, 1), at(6 * 14400, 1), market()), "6 bars, 1d 0h");
  assert.equal(timeSpan(at(3 * 14400, 1), at(0, 1), market()), "\u22123 bars, \u221212h 0m");
});

const texts = (tool, a, b) => tool.notes([{ x: 100, y: 500 }, { x: 300, y: 200 }], { points: [a, b], style: {} }, market()).flatMap((n) => n.lines);

test("measuring says both, each range only its own", () => {
  const [a, b] = [at(0, 1.08), at(2 * 14400, 1.085)];
  assert.deepEqual(texts(measure, a, b), ["0.00500 (0.46%) 50.0", "2 bars, 8h 0m"]);
  assert.deepEqual(texts(priceRange, a, b), ["0.00500 (0.46%) 50.0"]);
  assert.deepEqual(texts(dateRange, a, b), ["2 bars, 8h 0m"]);
});

test("the ranges are drawings in the positions group, measuring and zooming are not", () => {
  const positions = GROUPS.find((g) => g.title === "Positions").tools.map((t) => t.name);
  assert.deepEqual(positions, ["long-position", "short-position", "price-range", "date-range"]);
  for (const tool of [measure, zoomIn]) {
    assert.ok(tool.passing && !TOOLS.some((t) => t.name === tool.name));
    assert.equal(toolOf(tool.name).title, tool.title);
  }
});
