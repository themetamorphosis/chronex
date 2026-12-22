// Step 10: trading on the chart, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, open, press, setInput } from "./looks.mjs";
import { ask, at, back, forward, has, memory, openSession, pickInBar, playPause, session } from "./replay.mjs";
import { source } from "./source.mjs";

const { money, price, r } = await source("format.ts");
const START = at("2024-06-12T13:47Z");
const trades = async () => ask(`/api/sessions/${(await memory()).replay}/account`);
const panel = () => page.text(".trade-panel");
const problem = () => page.text(".problem");
const label = (line) => page.text(`[data-line="${line}"]`);
const begin = (more) => openSession("EUR_USD", START, { tf: "15m", ...more }, open);
/** The middle of a line's label, or of a button on it. */
const placeOf = (selector) =>
  page.run(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
const choose = (name, value) =>
  page.run(`(() => {
    const it = document.querySelector('[aria-label="${name}"]');
    it.value = "${value}";
    it.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
/** A market order through the window. */
async function trade(side, { size = "0.1", unit = "lots", stop, target }) {
  await press(`.quotes .${side}`);
  await choose("Size in", unit);
  await setInput("Size", size);
  if (stop) await setInput("Stop loss", stop);
  if (target) await setInput("Target", target);
  await until("what it would be", async () => (await page.text(".place"))?.includes("lots"));
  await press(".place");
  await until("a placed order", async () => !(await has(".order-window")));
}
/** The server refused something with 400, which the browser itself notes. Nothing else may be there. */
const onlyRefusals = (count) => {
  assert.equal(page.errors.length, count, page.errors.join("\n"));
  for (const error of page.errors.splice(0)) assert.match(error, /40[09]/);
};

test("risk 1%, start at minus the spread, and lose about $100 at the stop loss", async () => {
  await begin();
  const { quotes } = await trades();
  assert.equal(await page.text(".quotes"), `${price(quotes.bid, 5)} SELL ${price(quotes.spread, 1)} ${price(quotes.ask, 5)} BUY`);
  await press(".quotes .buy");
  await choose("Size in", "risk_percent");
  await setInput("Size", "1");
  await until("the refusal", async () => (await page.text(".refused"))?.includes("needs a stop loss"));
  assert.ok(await page.run(`document.querySelector(".place").disabled`));
  await setInput("Stop loss", "17");
  await choose("Target in", "r");
  await setInput("Target", "20");
  await until("the real risk and the target", async () => /Real risk\$.*\+20\.00R/.test(await page.text(".outcome")));
  // $100 / 17 pips is 0.588 lots, rounded down: 0.58 x 17 x $10 = $98.60.
  assert.match(await page.text(".outcome"), /0\.58 lots · 58,000 units Real risk\$98\.60 .*\u2212\$98\.60 · \u22121\.00R .*\+20\.00R/);
  assert.equal((await trades()).account.positions.length, 0, "typing places nothing");
  await press(".place");
  await until("a position", async () => (await trades()).account.positions.length);
  const { account } = await trades();
  const [p] = account.positions;
  assert.equal(p.entry, quotes.ask);
  assert.ok(p.profit < 0 && Math.abs(p.profit + quotes.spread * 5.8) < 0.001, `${p.profit} is the spread`);
  await until("its label", async () => (await label("entry-1"))?.includes(`Buy 0.58 · ${money(p.profit, true)}`));
  assert.ok((await panel()).includes(money(p.profit, true)));
  assert.ok((await label("stop-1")).includes("\u2212$98.60 · \u221217.0 pips · \u22121.00R"));

  await pickInBar("Jump ahead", "Next day");
  await until("the stop loss", async () => (await problem())?.startsWith("Stop loss of trade 1 filled at"));
  const after = await trades();
  assert.equal(after.account.positions.length, 0);
  assert.equal(after.filled[1].price, p.stop_loss);
  assert.ok(Math.abs(after.account.balance - 9901.4) < 0.001, `${after.account.balance}`);
  assert.ok((await page.text(".account")).includes("Positions 0 Orders 0 Balance $9,901.40 Equity $9,901.40"));
  // The size is remembered, the rest isn't.
  await page.reload();
  await until("the chart", () => has(".quotes .sell"));
  assert.ok((await page.text(".account")).includes("$9,901.40"));
  await press(".quotes .sell");
  assert.deepEqual(await page.run(`["Size", "Size in", "Stop loss"].map((n) => document.querySelector('[aria-label="' + n + '"]').value)`), ["1", "risk_percent", ""]);
  assert.deepEqual(page.errors, []);
});

test("drag a stop: playing pauses, the wrong side is refused, and it fills at the line", async () => {
  await begin({ speed: 0.1 });
  await trade("buy", { stop: "10" });
  await until("the label", async () => (await label("stop-1"))?.includes("10.0 pips"));
  const first = (await trades()).account.positions[0].stop_loss;
  await playPause();
  await until("play", () => has('[title^="Pause"]'));
  // By the line itself, far from its label. Where the mouse goes, the price on the axis goes.
  const [, y] = await placeOf('[data-line="stop-1"]');
  await page.dragDown(1200, y, y + 60, async () => {
    assert.ok(await has('[title^="Play"]'), "paused while dragging");
    await until("the new risk while dragging", async () => !(await label("stop-1")).includes("\u221210.0 pips"));
    assert.equal((await trades()).account.positions[0].stop_loss, first, "nothing changes before letting go");
  });
  await until("a changed stop", async () => (await trades()).account.positions[0].stop_loss < first);
  const moved = (await trades()).account.positions[0];
  await until("its label", async () => (await label("stop-1")).includes(`${money(moved.at_stop.profit, true)} ·`));
  assert.ok((await label("stop-1")).includes(r(moved.at_stop.r)));
  const [, lower] = await placeOf('[data-line="stop-1"]');
  assert.ok(Math.abs(lower - (y + 60)) <= 1, `${lower} is where it was dropped`);

  // By the label, to above the price.
  const [x] = await placeOf('[data-line="stop-1"] span');
  await page.dragDown(x, lower, lower - 250, () => until("the reason while dragging", async () => (await label("stop-1")).includes("must be below the current price")));
  await until("the refusal", async () => (await problem())?.startsWith("The stop loss of a buy must be below the current price"));
  assert.equal((await trades()).account.positions[0].stop_loss, moved.stop_loss);
  await until("the line back", async () => Math.abs((await placeOf('[data-line="stop-1"]'))[1] - lower) <= 1);
  onlyRefusals(1);
  // Escape leaves everything as it was.
  await page.dragDown(1200, lower, lower + 40, () => page.key("Escape"));
  assert.equal((await trades()).account.positions[0].stop_loss, moved.stop_loss);

  for (let i = 0; i < 400 && (await trades()).account.positions.length; i++) {
    const { now } = await session();
    await forward();
    await until("a step", async () => (await session()).now > now);
  }
  const { filled } = await trades();
  assert.deepEqual([filled.at(-1).what, filled.at(-1).price], ["stop_loss", moved.stop_loss]);
  await until("no lines", async () => !(await has("[data-line]")));
  assert.deepEqual(page.errors, []);
});

test("a stop loss and target from the entry's label, and x takes them away", async () => {
  await begin();
  await trade("sell", {});
  await until("the label", () => has('[title="Drag to set a stop loss"]'));
  const [x, y] = await placeOf('[title="Drag to set a stop loss"]');
  await page.dragDown(x, y, y - 80);
  await until("a stop loss", async () => (await trades()).account.positions[0].stop_loss);
  await until("its label", () => has('[title="Remove stop loss 1"]'));
  const [tx, ty] = await placeOf('[title="Drag to set a target"]');
  await page.dragDown(tx, ty, ty + 80);
  await until("a target", async () => (await trades()).account.positions[0].target);
  const [p] = (await trades()).account.positions;
  assert.ok(p.stop_loss > p.entry && p.target < p.entry);
  await until("its label", () => has('[title="Remove target 1"]'));
  await press('[title="Remove stop loss 1"]');
  await until("no stop loss", async () => (await trades()).account.positions[0].stop_loss === null);
  await until("no label", async () => !(await has('[title="Remove stop loss 1"]')));
  await press('[title="Close position 1"]');
  await until("nothing open", async () => (await trades()).account.positions.length === 0);
  assert.deepEqual(page.errors, []);
});

test("right-click a price: the orders that fit, then a waiting order that is moved, filled and marked", async () => {
  await begin();
  // Above the newest price, and right of the candles as well as on them.
  for (const x of [1770, 900]) {
    await page.rightClick(x, 300);
    await until("the menu", () => has(".candle-menu"));
    const items = await page.run(`[...document.querySelectorAll(".candle-menu button")].map((b) => b.innerText.trim().replace(/ [\\d.]+$/, ""))`);
    // After "Reset chart view" and "Copy price".
    assert.deepEqual(items.slice(1, 4), ["Copy price", "Buy stop", "Sell limit"]);
    await page.key("Escape");
  }
  await page.rightClick(900, 700);
  await until("the menu", () => has(".candle-menu"));
  const item = await page.run(`[...document.querySelectorAll(".candle-menu button")].find((b) => b.innerText.startsWith("Buy limit")).innerText`);
  await press(".candle-menu button", "Buy limit");
  await until("the window", () => has(".order-window"));
  assert.equal(await page.run(`document.querySelector('[aria-label="Order price"]').value`), item.split(" ").at(-1));
  await setInput("Order price", "2");
  await until("the refusal", async () => (await page.text(".refused"))?.startsWith("A buy limit must be below the current price"));
  const { quotes } = await trades();
  await setInput("Order price", (quotes.ask - 0.003).toFixed(5));
  await until("the button", async () => (await page.text(".place")) === "Buy limit 0.10 lots");
  await press(".place");
  await until("the order", async () => (await trades()).account.orders.length);
  await until("its label", async () => (await label("price-1"))?.includes("Buy limit 0.10 · 30.0 pips away"));
  assert.ok((await panel()).includes("Buy limit"));
  const [, y] = await placeOf('[data-line="price-1"]');
  await page.dragDown(1200, y, y - 40);
  await until("a moved order", async () => (await trades()).account.orders[0].away < 29);
  const limit = (await trades()).account.orders[0].price;

  await pickInBar("Jump ahead", "Next day");
  await until("the fill", async () => (await problem())?.startsWith("Limit order 1 filled at"));
  const [fill] = (await trades()).filled;
  assert.ok(fill.price <= limit);
  await press('[title="Close position 1"]');
  await until("the exit", async () => (await trades()).filled.length === 2);
  // Without lines, blue is only the entry's arrow and the Buy button, red the exit's arrow and the Sell button.
  await page.run(`document.querySelector(".quotes").style.visibility = "hidden"`);
  await page.move(900, 19);
  await until("no lines", async () => !(await has("[data-line]")));
  const { at: pixel } = await page.pixels();
  // The thin sides of an arrow are blended with the background, so nearly blue and nearly red count too.
  const seen = { blue: 0, red: 0 };
  for (let px = 1500; px < 1800; px++)
    for (let py = 100; py < 780; py++) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(pixel(px, py).slice(i, i + 2), 16));
      if (b - r > 60) seen.blue++;
      if (r - g > 60) seen.red++;
    }
  assert.ok(seen.blue > 30 && seen.red > 10, `the arrows: ${JSON.stringify(seen)}`);

  // Canceling one.
  await page.rightClick(900, 300);
  await press(".candle-menu button", "Sell limit");
  await until("the button", async () => (await page.text(".place"))?.includes("lots"));
  await press(".place");
  await until("its label", () => has('[title="Cancel order 2"]'));
  await press('[title="Cancel order 2"]');
  await until("no order", async () => (await trades()).account.orders.length === 0);
  assert.deepEqual(page.errors, []);
});

test("break-even, close part, reverse and close all, in the panel", async () => {
  await begin();
  await trade("sell", { size: "0.5", stop: "60" });
  const row = (name) => press(".trade-panel tbody .pick", name);
  const { account } = await trades();
  await row("Break-even");
  await until("a refusal, because of the spread", async () => (await problem())?.includes("must be above the current price"));
  onlyRefusals(1);
  await row("Close part");
  await setInput("Lots to close", "0.2");
  await row("Close these lots");
  await until("0.30 lots", async () => (await trades()).account.positions[0].lots === 0.3);
  // Until the short is in profit.
  for (let i = 0; i < 60 && !((await trades()).account.positions[0]?.profit > 5); i++) {
    const { now } = await session();
    await forward();
    await until("a step", async () => (await session()).now > now);
  }
  await row("Break-even");
  await until("the stop at the entry", async () => (await trades()).account.positions[0].stop_loss === account.positions[0].entry);
  await until("nothing at risk", async () => (await label("stop-1"))?.includes("$0.00 · 0.0 pips"));
  await row("Reverse");
  await until("a long", async () => (await trades()).account.positions[0].side === "buy");
  await trade("sell", { size: "0.1" });
  assert.equal((await trades()).account.positions.length, 2, "a sell doesn't close the long");
  await press(".trade-panel th .pick", "Close all");
  await until("nothing open", async () => (await trades()).account.positions.length === 0);
  await until("the panel", async () => (await panel()).includes("No open positions or orders"));
  assert.ok((await page.text(".account")).includes(`Balance ${money((await trades()).account.balance)}`));
  // The panel can be closed, and stays closed.
  await press(".account");
  assert.equal(await has(".trade-panel"), false);
  assert.equal((await memory()).panel, false);
  assert.deepEqual(page.errors, []);
});

test("going back before a trade asks first, then the trade is gone", async () => {
  await begin();
  await forward();
  await until("a step", async () => (await session()).now > START);
  await trade("buy", { stop: "50" });
  const { now } = await session();
  await back();
  await until("the question", async () => (await page.text('[aria-label="Undo trades"]'))?.includes("undoes 1 trade"));
  await press('[aria-label="Undo trades"] button', "Stay here");
  assert.equal((await session()).now, now);
  assert.equal((await trades()).account.positions.length, 1);
  await back();
  await until("the question", () => has('[aria-label="Undo trades"]'));
  await press('[aria-label="Undo trades"] button', "Go back");
  await until("an earlier time", async () => (await session()).now < now);
  const { account, filled } = await trades();
  assert.deepEqual([account.positions, account.balance, filled], [[], 10000, []]);
  await until("no lines", async () => !(await has("[data-line]")));
  await until("the balance", async () => (await page.text(".account")).includes("Positions 0 Orders 0 Balance $10,000.00 Equity $10,000.00"));
  // Both questions were an answer 409.
  onlyRefusals(2);
});

test("the browser shows what the server says, and works out no money itself", async () => {
  await begin();
  await trade("buy", { stop: "50", target: "50" });
  await page.run(`(() => {
    const real = window.fetch;
    window.fetch = async (...all) => {
      const reply = await real(...all);
      if (!/move|orders/.test(all[0])) return reply;
      const body = await reply.json();
      const [p] = body.account.positions;
      Object.assign(body.account, { balance: 1234.56, equity: 2345.67 });
      Object.assign(p, { profit: 77.77, pips: 7.7, r: 0.77 });
      Object.assign(p.at_stop, { profit: -88.88, pips: -8.8, r: -0.88 });
      return new Response(JSON.stringify(body), { status: reply.status });
    };
  })()`);
  await forward();
  await until("the server's profit", async () => (await label("entry-1")).includes("+$77.77 · +7.7 pips · +0.77R"));
  assert.ok((await label("stop-1")).includes("\u2212$88.88 · \u22128.8 pips · \u22120.88R"));
  assert.ok((await page.text(".account")).includes("Balance $1,234.56 Equity $2,345.67"));
  assert.ok((await panel()).includes("+$77.77"));
  assert.deepEqual(page.errors, []);
});

test("nothing to trade with outside a replay", async () => {
  await open();
  for (const part of [".quotes", ".account", ".trade-panel", ".trade-labels"]) assert.equal(await has(part), false, part);
  assert.deepEqual(page.errors, []);
});
