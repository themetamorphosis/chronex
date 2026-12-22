// Step 11: how results are written. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { duration, percent } = await source("format.ts");

test("percentages and durations", () => {
  assert.deepEqual([percent(5 / 9), percent(0.05, true), percent(-0.0123, true), percent(0)], ["55.6%", "+5.0%", "\u22121.2%", "0.0%"]);
  assert.deepEqual([60, 3540, 3600, 8100, 86400, 273600].map(duration), ["1m", "59m", "1h 0m", "2h 15m", "1d 0h", "3d 4h"]);
});
