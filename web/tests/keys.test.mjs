// The list of keys, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { JUNE, open, page } from "./looks.mjs";
import { has } from "./replay.mjs";

const CTRL = 2;

test("Ctrl+/ opens and closes the list of keys", async () => {
  await open({ place: JUNE });
  assert.ok(!(await has(".key-list")));
  await page.shortcut("Slash", CTRL);
  await until("the list", () => has(".key-list"));
  const list = await page.text(".key-list");
  for (const line of ["Go to date Alt+G", "Step forward Shift+Right", "Trend line Alt+T", "Rectangle Alt+Shift+R", "Undo Ctrl+Z"])
    assert.ok(list.includes(line), `${line} is not in: ${list}`);
  // All of it is on the screen.
  assert.ok(await page.run(`(() => { const r = document.querySelector(".key-list").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()`));
  await page.shortcut("Slash", CTRL);
  await until("no list", async () => !(await has(".key-list")));
  await page.shortcut("Slash", CTRL);
  await page.key("Escape");
  await until("no list", async () => !(await has(".key-list")));
  assert.deepEqual(page.errors, []);
});
