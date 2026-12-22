// Step 14, group 1: where the seven line tools draw, and what the info line says. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { beyond } = await source("drawings/geometry.ts");
const { GROUPS, toolOf } = await source("drawings/tools/index.ts");

const AREA = { width: 1000, height: 600 };
const lines = (tool, ...points) => toolOf(tool).lines(points.map(([x, y]) => ({ x, y })), AREA);
const outside = ({ x, y }) => x < 0 || x > AREA.width || y < 0 || y > AREA.height;
const onLine = (a, b, p) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 1e-3 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(p.x - a.x, p.y - a.y) + 1e-6;

test("the trend lines group, with the keys of TradingView", () => {
  const group = GROUPS.find((g) => g.title === "Trend lines").tools;
  for (const name of ["horizontal-line", "vertical-line", "cross-line", "ray", "extended-line", "arrow", "info-line"])
    assert.ok(group.includes(toolOf(name)), name);
  assert.deepEqual(["horizontal-line", "vertical-line", "cross-line"].map((name) => toolOf(name).key), ["Alt+H", "Alt+V", "Alt+C"]);
});

test("horizontal, vertical and cross line go across the whole chart", () => {
  const across = [{ x: 0, y: 200 }, { x: 1000, y: 200 }];
  const down = [{ x: 300, y: 0 }, { x: 300, y: 600 }];
  assert.deepEqual(lines("horizontal-line", [300, 200]), [across]);
  assert.deepEqual(lines("vertical-line", [300, 200]), [down]);
  assert.deepEqual(lines("cross-line", [300, 200]), [across, down]);
});

test("a ray goes on past its second point, an extended line past both, in every direction", () => {
  const from = { x: 400, y: 300 };
  for (const [dx, dy] of [[10, 0], [-10, 0], [0, 10], [0, -10], [7, -3], [-1, 9]]) {
    const through = { x: from.x + dx, y: from.y + dy };
    const [[start, end]] = lines("ray", [from.x, from.y], [through.x, through.y]);
    assert.deepEqual(start, from);
    assert.ok(outside(end) && onLine(from, through, end), `${dx},${dy} goes on`);
    assert.ok((end.x - from.x) * dx + (end.y - from.y) * dy > 0, "the right way");
    const [[a, b]] = lines("extended-line", [from.x, from.y], [through.x, through.y]);
    assert.ok(outside(a) && outside(b) && onLine(from, through, a) && onLine(from, through, b));
    assert.ok((a.x - from.x) * dx + (a.y - from.y) * dy < 0, "and back");
  }
  // From far off the chart it still reaches all the way across.
  const far = beyond({ x: -1e6, y: 300 }, { x: -999_999, y: 300 }, AREA);
  assert.ok(far.x > AREA.width);
  // Both points in the same place give nothing to go on with, and no broken numbers.
  assert.deepEqual(lines("ray", [5, 5], [5, 5]), [[{ x: 5, y: 5 }, { x: 5, y: 5 }]]);
});

test("an arrow has two strokes back from its end", () => {
  const head = toolOf("arrow").head([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  assert.equal(head.length, 2);
  for (const [at, wing] of head) {
    assert.deepEqual(at, { x: 200, y: 100 });
    assert.ok(wing.x < 200 && Math.abs(Math.hypot(wing.x - 200, wing.y - 100) - 12) < 1e-9);
  }
  assert.ok((head[0][1].y - 100) * (head[1][1].y - 100) < 0, "one on each side");
  assert.deepEqual(toolOf("arrow").head([{ x: 1, y: 1 }, { x: 1, y: 1 }]), []);
});

test("the info line: price, percent, pips, candles, time and angle, worked out by hand", () => {
  const info = toolOf("info-line");
  const points = [{ time: 0, price: 1.1 }, { time: 172_800, price: 1.089 }];
  const market = { decimals: 5, placeOf: (time) => time / 14_400 };
  const [note] = info.notes([{ x: 100, y: 100 }, { x: 200, y: 200 }], { points }, market);
  assert.deepEqual(note.lines, ["\u22120.01100 (\u22121.00%) \u2212110.0", "12 bars, 2d 0h", "\u221245\u00b0"]);
  assert.deepEqual([note.at, note.above], [{ x: 200, y: 214 }, false]);
  const [back] = info.notes([{ x: 200, y: 200 }, { x: 100, y: 100 }], { points: [points[1], points[0]] }, market);
  assert.deepEqual(back.lines, ["0.01100 (1.01%) 110.0", "\u221212 bars, \u22122d 0h", "135\u00b0"]);
  assert.equal(back.above, true);
});
