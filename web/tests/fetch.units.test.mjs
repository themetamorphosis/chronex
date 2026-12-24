// What can be chosen in the window Price data, and how it writes the time left. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { amounts, READY_YEARS, timeLeft } = await source("prices/amounts.ts");
const BOTH = ["EUR_USD", "XAU_USD"];
const at = (day) => Date.parse(`${day}T12:00Z`) / 1000;

test("choices begin that many years ago", () => {
  const list = amounts(at("2026-12-23"), BOTH, {});
  assert.deepEqual(list.map((a) => a.from), ["2025-12-23", "2023-12-23", "2021-12-23", "2016-12-23", "2003-05-04"]);
  assert.deepEqual(list.map((a) => a.size), [14, 42, 71, 141, 333]);
  assert.ok(list.every((a) => !a.here));
});

test("the ready-made files have years of their own", () => {
  const list = amounts(at("2026-12-23"), ["EUR_USD"], {}, READY_YEARS);
  assert.deepEqual(list.map((a) => [a.name, a.from]), [["1 year", "2025-12-23"], ["2 years", "2024-12-23"], ["5 years", "2021-12-23"], ["10 years", "2016-12-23"], ["Everything since May 2003", "2003-05-04"]]);
});

test("what is already here is told, also if it began on a weekend", () => {
  const here = (first) => amounts(at("2026-12-23"), BOTH, { EUR_USD: at("2003-05-05"), XAU_USD: at(first) }).filter((a) => a.here).length;
  assert.equal(here("2024-01-01"), 1);
  assert.equal(here("2023-12-26"), 2);
  assert.equal(here("2003-05-05"), 5);
  assert.equal(here("2026-06-01"), 0);
});

test("only the chosen pairs count", () => {
  const firsts = { EUR_USD: at("2003-05-05") };
  const [, three] = amounts(at("2026-12-23"), ["EUR_USD"], firsts);
  assert.deepEqual([three.size, three.here], [20, true]);
  assert.equal(amounts(at("2026-12-23"), ["XAU_USD"], firsts)[1].here, false);
  assert.equal(amounts(at("2026-12-23"), BOTH, firsts)[1].here, false);
});

test("the time left is only as exact as it can be known", () => {
  const texts = { 3: "A few seconds left", 38: "About 40 seconds left", 58: "About 1 min left", 260: "About 4 min left", 3580: "About 1 h left", 7700: "About 2 h 10 min left" };
  for (const [seconds, text] of Object.entries(texts)) assert.equal(timeLeft(Number(seconds)), text);
});
