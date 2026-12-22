// Step 10: how trades are written and which lines they get. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { money, pips, r, lots } = await source("format.ts");
const { fitting, isBought, linesOf, moveTo, removal } = await source("trading/lines.ts");

test("money, pips, R and lots", () => {
  assert.deepEqual([money(10000), money(-1234.5), money(12.5, true), money(-0.001, true)], ["$10,000.00", "\u2212$1,234.50", "+$12.50", "$0.00"]);
  assert.deepEqual([pips(20), pips(-0.3), pips(0)], ["+20.0 pips", "\u22120.3 pips", "0.0 pips"]);
  assert.deepEqual([r(2), r(-1), r(null)], ["+2.00R", "\u22121.00R", "\u2014"]);
  assert.deepEqual([lots(0.5), lots(1.23456)], ["0.50", "1.23456"]);
});

test("which orders fit a price", () => {
  const at = (price) => fitting(price, 1.1, 1.1002).map(({ side, kind }) => `${side} ${kind}`);
  assert.deepEqual(at(1.09), ["buy limit", "sell stop"]);
  assert.deepEqual(at(1.11), ["buy stop", "sell limit"]);
  assert.deepEqual(at(1.1001), ["buy limit", "sell limit"], "inside the spread");
  assert.deepEqual([at(1.1), at(1.1002)], [["buy limit"], ["sell limit"]], "exactly at the bid or ask one of them is refused");
});

test("lines, also the one that is being dragged", () => {
  const account = {
    positions: [{ id: 1, side: "buy", entry: 1.1, stop_loss: 1.09, target: null }],
    orders: [{ id: 2, side: "sell", kind: "limit", price: 1.12, stop_loss: null, target: 1.1 }],
  };
  const lines = (dragged) => linesOf(account, dragged).map((l) => `${l.what} ${l.id} ${l.price}`);
  assert.deepEqual(lines(), ["entry 1 1.1", "stop 1 1.09", "price 2 1.12", "target 2 1.1"]);
  assert.deepEqual(lines({ id: 1, what: "stop", price: 1.095 })[1], "stop 1 1.095");
  assert.deepEqual(lines({ id: 1, what: "target", price: 1.13 })[2], "target 1 1.13", "a new one");
  assert.deepEqual(moveTo(1, "stop", 1.095), { change: 1, stop_loss: { price: 1.095 } });
  assert.deepEqual(moveTo(2, "price", 1.13), { change: 2, price: 1.13 });
  assert.deepEqual([removal(1, "entry")[1], removal(2, "price")[1], removal(1, "stop")[1]], [{ close: 1 }, { cancel: 2 }, { change: 1, stop_loss: null }]);
});

test("arrows: opening a long and closing a short are both bought", () => {
  const bought = (side, what) => isBought({ side, what });
  assert.deepEqual([bought("buy", "market"), bought("buy", "stop_loss"), bought("sell", "stop"), bought("sell", "target")], [true, false, false, true]);
});
