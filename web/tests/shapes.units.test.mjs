// Step 14, group 4: the form of the shapes, and what may be saved. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { shiftOf, parallelChannel } = await source("drawings/tools/channel.ts");
const { ellipseOf } = await source("drawings/tools/ellipse.ts");
const { triangle } = await source("drawings/tools/triangle.ts");
const { path } = await source("drawings/tools/path.ts");
const { highlighter } = await source("drawings/tools/highlighter.ts");
const { isStyle, STANDARD } = await source("drawings/model.ts");
const { standardOf, groupOf } = await source("drawings/tools/index.ts");

const at = (x, y) => ({ x, y });
const near = (a, b) => assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9, `${JSON.stringify(a)} is ${JSON.stringify(b)}`);

test("parallel channel: the other line goes through the third point", () => {
  // The first line falls 1 in 2. At x = 100 it is at 150, so a third point at 190 lies 40 below.
  const points = [at(0, 100), at(200, 200), at(100, 190)];
  near(shiftOf(points), at(0, 40));
  assert.deepEqual(parallelChannel.lines(points), [[at(0, 100), at(200, 200)], [at(0, 140), at(200, 240)]]);
  assert.deepEqual(parallelChannel.handles(points), [at(0, 100), at(200, 200), at(0, 140)]);
  const { areas, lines } = parallelChannel.shapes(points, { style: standardOf("parallel-channel") });
  assert.equal(areas[0].points.length, 4);
  assert.deepEqual(lines, [[at(0, 120), at(200, 220), undefined, "dashed"]]);
  // Beside an upright line it lies to the side.
  near(shiftOf([at(50, 0), at(50, 100), at(80, 40)]), at(30, 0));
});

test("ellipse: two ends of one axis, and as wide as the third point is from it", () => {
  const { at: on, around } = ellipseOf([at(100, 100), at(300, 100), at(250, 150)]);
  near(on(0), at(300, 100));
  near(on(Math.PI), at(100, 100));
  near(on(Math.PI / 2), at(200, 150));
  near(on(-Math.PI / 2), at(200, 50));
  assert.equal(around.length, 120);
  // A slanted one keeps every point at the same sum of squares.
  const slanted = ellipseOf([at(0, 0), at(60, 80), at(30 - 8, 40 + 6)]);
  near(slanted.at(Math.PI / 2), at(22, 46));
});

test("triangle, path and highlighter", () => {
  const [a, b, c, d] = [at(0, 0), at(10, 0), at(5, 8), at(30, 8)];
  assert.deepEqual(triangle.lines([a, b, c]), [[a, b], [b, c], [c, a]]);
  assert.deepEqual(path.lines([a, b, c, d]), [[a, b], [b, c], [c, d]]);
  // The head is at the end of the last part.
  assert.ok(path.head([a, b, c, d]).every(([from]) => from === d));
  assert.equal(highlighter.freehand, true);
  assert.equal(standardOf("highlighter").width, 20);
  assert.ok(isStyle(standardOf("highlighter")));
  assert.ok(!isStyle({ ...STANDARD, width: 25 }));
  assert.equal(groupOf("highlighter").title, "Brush and shapes");
  assert.equal(groupOf("parallel-channel").title, "Trend lines");
});
