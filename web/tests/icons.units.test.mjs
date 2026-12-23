// Every icon is sharp and drawn in the same way. Run with `make verify`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { source } from "./source.mjs";

const icons = await source("icons.ts");
const { TOOLS } = await source("drawings/tools/index.ts");
const SIZES = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, A: 7, Z: 0 };

/** The straight lines of a path, and all places it goes to. */
function read(path) {
  const parts = path.match(/[a-z]|-?(?:\d*\.\d+|\d+)/gi);
  let [x, y, x0, y0, i] = [0, 0, 0, 0, 0];
  let letter;
  const lines = [];
  const places = [];
  while (i < parts.length) {
    if (/[a-z]/i.test(parts[i])) letter = parts[i++];
    const kind = letter.toUpperCase();
    assert.ok(kind in SIZES, `${letter} in ${path}`);
    const n = parts.slice(i, (i += SIZES[kind])).map(Number);
    assert.ok(n.length === SIZES[kind] && n.every(Number.isFinite), `complete numbers in ${path}`);
    const from = [x, y];
    const own = letter !== kind;
    if (kind === "Z") [x, y] = [x0, y0];
    else if (kind === "H") x = n[0] + (own ? x : 0);
    else if (kind === "V") y = n[0] + (own ? y : 0);
    else [x, y] = [n.at(-2) + (own ? x : 0), n.at(-1) + (own ? y : 0)];
    if (kind === "M") {
      [x0, y0] = [x, y];
      letter = own ? "l" : "L";
    } else if ("LHVZ".includes(kind)) lines.push([...from, x, y]);
    places.push([x, y]);
  }
  return { lines, places };
}

const near = (a, b) => Math.abs(a - b) < 1e-6;
const half = (n) => near(n - Math.floor(n), 0.5);

for (const [name, path] of Object.entries(icons))
  test(`${name} is sharp and inside its box`, () => {
    const { lines, places } = read(path);
    for (const [x1, y1, x2, y2] of lines) {
      if (near(x1, x2) && near(y1, y2)) continue;
      if (near(x1, x2)) assert.ok(half(x1), `the upright line at ${x1}`);
      if (near(y1, y2)) assert.ok(half(y1), `the level line at ${y1}`);
    }
    for (const place of places.flat()) assert.ok(place >= 2 && place <= 26, `${place} is inside`);
  });

test("every tool has an icon of its own from icons.ts", () => {
  const all = Object.values(icons);
  for (const { name, icon } of TOOLS) assert.ok(all.includes(icon), name);
  assert.equal(new Set(TOOLS.map((tool) => tool.icon)).size, TOOLS.length);
});

test("no icon is drawn anywhere with the old thicker lines", () => {
  const folder = join(import.meta.dirname, "../src");
  // The logo isn't an icon and has lines of its own thickness.
  for (const file of readdirSync(folder, { recursive: true }).filter((f) => f.endsWith(".tsx") && f !== "Logo.tsx"))
    assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), /width="28"[^>]*strokeWidth="/, file);
});
