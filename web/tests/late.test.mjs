// Answers that come late, get lost or are about a session that changed meanwhile, in a real browser: the chart, the
// prices, the trades and the clock must always belong together. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, ALT, open, press, setInput, shows } from "./looks.mjs";
import { ask, at, back, forward, has, legend, memory, ohlc, openSession, pickInBar, playPause, session } from "./replay.mjs";
import { source } from "./source.mjs";

const { money, price } = await source("format.ts");
const NOW = at("2024-02-14T13:47Z");
/** EUR/USD, middle prices: the last minute at 13:47 and the one after it. */
const [AT_47, AT_48] = ["1.07123", "1.07098"];
const HERE = { time: NOW - 60, offset: 0, spacing: 6 };
const button = ".replay-button > button";
const problem = () => page.text(".problem");
const label = (line) => page.text(`[data-line="${line}"]`);
const away = () => page.move(900, 19);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const trades = async (id) => ask(`/api/sessions/${id ?? (await memory()).replay}/account`);
const post = async (path, body) =>
  (await fetch(`${app.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
/** The browser itself notes answers that aren't ok. Nothing else may be there. */
const onlyRefusals = () => {
  for (const error of page.errors.splice(0)) assert.match(error, /40[09]|412/);
};

/**
 * From now on the page's requests can be disturbed. A rule is `[what, method and address]`, and the first that fits
 * counts: `hold` keeps the answer back until `release`, `lose` lets the server do it but drops its answer, `fail`
 * never reaches the server, `late` takes a while to get there. A third part names a gate of its own, which can be released before the others.
 * `net.orders` has every order and preview with what the server said.
 */
async function disturb(...rules) {
  await page.run(`(() => {
    window.net ??= { real: window.fetch.bind(window), log: [], orders: [] };
    net.rules = ${JSON.stringify(rules)};
    net.gates ??= {};
    window.fetch = async (path, how = {}) => {
      const asked = (how.method ?? "GET") + " " + path;
      net.log.push(asked);
      const [what, , name = "all"] = net.rules.find(([, pattern]) => new RegExp(pattern).test(asked)) ?? [];
      if (what === "fail") throw new TypeError("Failed to fetch");
      if (what === "late") await new Promise((done) => setTimeout(done, 200));
      const answer = await net.real(path, how);
      if (/\\/orders$/.test(path)) {
        const { preview = false, revision } = JSON.parse(how.body);
        net.orders.push({ preview, revision, status: answer.status, answer: await answer.clone().json() });
      }
      if (what === "lose") throw new TypeError("Failed to fetch");
      if (what === "hold") await new Promise((done, failed) => {
        (net.gates[name] ??= Promise.withResolvers()).promise.then(done);
        how.signal?.addEventListener("abort", () => failed(how.signal.reason));
      });
      return answer;
    };
  })()`);
}
const release = (gate) =>
  page.run(`(() => {
    for (const name of ${JSON.stringify(gate ? [gate] : null)} ?? Object.keys(net.gates)) (net.gates[name]?.resolve(), delete net.gates[name]);
    net.rules = ${gate ? `net.rules.filter(([, , name]) => name !== ${JSON.stringify(gate)})` : "[]"};
  })()`);
const requests = () => page.run("net.log");
/** Every price in the legend, the newest candle's if the mouse is beside the chart. */
const closing = async () => {
  await away();
  return (await legend()).match(/ C([\d.]+)/)?.[1];
};

async function startAtDate() {
  await press(button);
  await until("the bar or the question", async () => (await has(".replay-bar")) || (await has(".replay-button .menu")));
  if (await has(".replay-button .menu")) await press(".replay-button .menu button", "Start new");
  await until("the bar", () => has(".replay-bar"));
  await pickInBar("Where to start", "Select date");
  await until("the date box", () => has(".go-to"));
  await setInput("Date", "2024-02-14");
  await setInput("Time", "19:47");
  await press(".go-to button", "Start");
}

test("Alt+R while a replay opens shows and asks for nothing later", async () => {
  await open({ tf: "1m", place: HERE }, "1m");
  await disturb(["hold", "sessions/\\d+/candles"]);
  await startAtDate();
  await until("the clock", async () => (await page.text(".clock")).includes("Wed 14 Feb '24 19:47:00"));
  assert.equal(await closing(), AT_47, "what was already loaded ends at the start");
  await page.move(1700, 500);
  assert.ok((await legend()).includes(AT_47), "also right of it");
  await page.shortcut("KeyR", ALT);
  await page.drag(300, 1500, 500, 100);
  await wait(300);
  assert.equal(await closing(), AT_47);
  const log = await requests();
  const since = log.slice(log.findIndex((r) => r === "POST /api/sessions"));
  assert.deepEqual(since.filter((r) => r.includes("/api/candles")), [], "only the session is asked");
  await release();
  await wait(500);
  assert.equal(await closing(), AT_47);
  const { candles } = await ask(`/api/sessions/${(await memory()).replay}/candles?tf=1m&limit=1`);
  assert.ok((await legend()).includes(ohlc(candles[0])));
  assert.deepEqual(page.errors, []);
});

test("if the candles of a replay can't be loaded, later ones still go away", async () => {
  await open({ tf: "4h", place: { ...HERE, time: at("2024-02-14T10:00Z") } }, "4h");
  await disturb(["fail", "sessions/\\d+/candles"]);
  await startAtDate();
  await until("the problem", async () => (await problem())?.includes("Can't reach the server"));
  // The 4h candle of 10:00 runs until 14:00, so the one before it is the last that may be seen.
  const [before] = (await ask(`/api/candles?symbol=EUR_USD&tf=4h&before=${at("2024-02-14T10:00Z")}&limit=1`)).candles;
  await away();
  assert.ok((await legend()).includes(ohlc(before)), await legend());
  // Scrolling doesn't bring them back.
  await page.drag(1500, 300, 500, 100);
  await wait(300);
  const log = await requests();
  assert.deepEqual(log.slice(log.indexOf("POST /api/sessions")).filter((r) => r.includes("/api/candles")), []);
  await release();
  await page.shortcut("KeyR", ALT);
  await until("the unfinished candle", async () => (await closing()) === AT_47);
  assert.equal(await has(".problem"), false);
  assert.deepEqual(page.errors, []);
});

test("going back hides later candles at once, also when the new ones don't come", async () => {
  await openSession("EUR_USD", at("2024-03-20T13:47Z"), { tf: "1h" }, open);
  await disturb(["fail", "/candles"]);
  await pickInBar("Where to start", "Select date");
  await until("the date box", () => has(".go-to"));
  await setInput("Date", "2024-02-14");
  await setInput("Time", "19:47");
  await press(".go-to button", "Start");
  await until("the clock", async () => (await page.text(".clock")).includes("14 Feb '24 19:47:00"));
  await until("the problem", async () => (await problem())?.includes("Can't reach the server"));
  const [before] = (await ask(`/api/candles?symbol=EUR_USD&tf=1h&before=${at("2024-02-14T13:00Z")}&limit=1`)).candles;
  await away();
  assert.ok((await legend()).includes(ohlc(before)), await legend());
  await release();
  await forward();
  await until("the next candle", async () => (await page.text(".clock")).includes("20:00:00"));
  const [candle] = (await ask(`/api/sessions/${(await memory()).replay}/candles?tf=1h&limit=1`)).candles;
  await until("it on the chart", async () => (await away(), await legend()).includes(ohlc(candle)));
  assert.deepEqual(page.errors, []);
});

test("Continue doesn't open a session any more once another symbol is chosen", async () => {
  const { id } = await post("/api/sessions", { name: "Late", symbol: "EUR_USD", start: NOW });
  await open({ symbol: "EUR_USD", tf: "15m" }, "15m");
  await disturb(["hold", `sessions/${id}/account`]);
  await press(button);
  await until("the question", () => has(".replay-button .menu"));
  await press(".replay-button .menu button", "Continue");
  await press(".symbol-button");
  await press(".symbol .menu button", "XAUUSD");
  await until("gold", async () => (await legend()).startsWith("Gold"));
  await release();
  await wait(500);
  assert.ok((await legend()).startsWith("Gold"), await legend());
  assert.equal(await page.text(".symbol-button"), "XAUUSD");
  for (const part of [".replay-bar", ".quotes", ".account"]) assert.equal(await has(part), false, part);
  assert.equal((await memory()).replay, undefined);

  // The same for a new session, and when the replay is closed before it is there.
  await disturb(["hold", "POST /api/sessions"]);
  await startAtDate();
  await press('[title="Close replay"]');
  await release();
  await wait(500);
  assert.equal(await has(".replay-bar"), false);
  assert.equal((await memory()).replay, undefined);
  await disturb(["hold", "POST /api/sessions"], ["fail", "/account"]);
  await startAtDate();
  await press('[title="Close replay"]');
  await page.run(`(() => { net.rules = [["fail", "/account"]]; Object.values(net.gates).forEach((gate) => gate.resolve()); })()`);
  await wait(500);
  assert.equal(await has(".replay-bar"), false, "a failure doesn't open it again");
  assert.equal(await has(".problem"), false);
  assert.deepEqual(page.errors, []);
});

test("the order button waits for the answer about exactly this order", async () => {
  await openSession("EUR_USD", NOW, { tf: "15m", size: { value: "0.1", unit: "lots" } }, open);
  const place = () => page.run(`(({ disabled, innerText }) => ({ disabled, text: innerText }))(document.querySelector(".place"))`);
  await disturb();
  await press(".quotes .buy");
  await setInput("Stop loss", "20");
  await until("the preview", async () => (await page.text(".outcome")).includes("$20.00"));
  assert.deepEqual(await place(), { disabled: false, text: "Buy 0.10 lots" });
  await disturb(["hold", "/orders"]);
  await setInput("Size", "1");
  await wait(50);
  assert.deepEqual(await place(), { disabled: true, text: "Buy" });
  await press(".place");
  await wait(300);
  assert.equal((await page.text(".outcome")).includes("$20.00"), false, "the old numbers are gone");
  assert.equal((await trades()).account.positions.length, 0);
  await release();
  await until("the new preview", async () => (await place()).text === "Buy 1.00 lots");
  assert.ok((await page.text(".outcome")).includes("$200.00"));

  // The same order, but the price moved on.
  await disturb(["hold", "/orders"]);
  await forward();
  await until("a step", async () => (await page.text(".clock")).includes("20:00:00"));
  assert.equal((await place()).disabled, true);
  await release();
  await until("the preview", async () => !(await place()).disabled);
  await press(".place");
  await until("a position", async () => (await trades()).account.positions.length);
  assert.equal((await trades()).account.positions[0].lots, 1);
  assert.deepEqual(page.errors, []);
});

test("a lost answer to a step: the screen catches up before anything is traded", async () => {
  await openSession("EUR_USD", NOW, { tf: "1m", watchlist: true, panel: true }, open);
  await disturb(["lose", "/move"]);
  await forward();
  await until("the time of the server", async () => (await page.text(".clock")).includes("19:48:00"));
  const { quotes } = await trades();
  assert.equal(quotes.ask, 1.07099);
  await until("its prices", async () => (await page.text(".quotes")).includes(price(quotes.ask, 5)));
  assert.ok((await problem())?.includes("got lost"), await problem());
  await until("its candle", async () => (await closing()) === AT_48);
  await until("the watchlist", async () => (await page.text(".watchlist")).includes(AT_48));

  // Now the server can't be asked either. Nothing is traded until it is known how things are.
  await disturb();
  await post(`/api/sessions/${(await memory()).replay}/orders`, { place: "limit", side: "buy", price: 1.05, lots: 1 });
  await disturb(["lose", "/move"], ["fail", "/account"], ["fail", "/candles"]);
  await forward();
  await until("the reason", async () => (await problem())?.includes("changed somewhere else") || (await problem())?.includes("Can't reach"));
  await release();
  // This only brings the screen up to date.
  await forward();
  await until("the order of the other tab", async () => (await page.text(".account"))?.includes("Orders 1"));
  assert.equal((await session()).now, NOW + 60);
  assert.ok((await page.text(".clock")).includes("19:48:00"));

  await disturb(["lose", "/move"], ["fail", "/account"]);
  await forward();
  await until("the reason", async () => (await problem())?.includes("Can't reach"));
  assert.ok((await page.text(".clock")).includes("19:48:00"));
  assert.equal((await session()).now, NOW + 120);
  await press('[title="Cancel order 1"]');
  await wait(300);
  assert.equal((await trades()).account.orders.length, 1, "an old screen can't cancel anything");
  await release();
  await press('[title="Cancel order 1"]');
  await until("the time of the server", async () => (await page.text(".clock")).includes("19:49:00"));
  assert.ok((await problem())?.includes("got lost"), await problem());
  assert.equal((await trades()).account.orders.length, 1, "first look, then again");
  await press('[title="Cancel order 1"]');
  await until("no order", async () => (await trades()).account.orders.length === 0);
  onlyRefusals();
});

test("another tab moves the clock: this one shows it and does nothing", async () => {
  const { id } = await openSession("EUR_USD", NOW, { tf: "15m", panel: true }, open);
  await disturb();
  await press(".quotes .buy");
  await until("the preview", async () => (await page.text(".place")).includes("lots"));
  await post(`/api/sessions/${id}/move`, { step: "1h" });
  await press(".place");
  await until("the new time", async () => (await page.text(".clock")).includes("20:00:00"));
  await until("the reason", async () => (await page.text(".order-window .refused"))?.includes("changed somewhere else"));
  assert.equal((await trades()).account.positions.length, 0);
  // Also when only candles were asked.
  await post(`/api/sessions/${id}/move`, { step: "1h" });
  await press(".intervals > button", "5m");
  await until("the new time", async () => (await page.text(".clock")).includes("21:00:00"));
  await shows("5m");
  const [candle] = (await ask(`/api/sessions/${id}/candles?tf=5m&limit=1`)).candles;
  await until("the newest candle", async () => (await away(), await legend()).includes(ohlc(candle)));
  onlyRefusals();
});

test("a yes to undoing one trade doesn't undo two", async () => {
  const { id } = await openSession("EUR_USD", NOW, { tf: "1m" }, open);
  await forward();
  await until("a step", async () => (await page.text(".clock")).includes("19:48:00"));
  await disturb();
  await press(".quotes .buy");
  await until("the preview", async () => (await page.text(".place")).includes("lots"));
  await press(".place");
  await until("a trade", () => has('[data-line="entry-1"]'));
  const question = () => page.text('[aria-label="Undo trades"]');
  await back();
  await until("the question", async () => (await question())?.includes("undoes 1 trade."));
  await post(`/api/sessions/${id}/orders`, { place: "market", side: "sell", lots: 1 });
  await press('[aria-label="Undo trades"] button', "Go back");
  await until("the new question", async () => (await question())?.includes("undoes 2 trades."));
  assert.equal((await trades()).account.positions.length, 2);
  assert.ok((await page.text(".account")).includes("Positions 2"));
  await press('[aria-label="Undo trades"] button', "Go back");
  await until("both gone", async () => (await trades()).account.positions.length === 0);
  assert.equal((await session()).now, NOW);
  onlyRefusals();
});

test("the watchlist hides later prices at once after a step back", async () => {
  await openSession("EUR_USD", NOW + 60, { tf: "1m", watchlist: true }, open);
  const list = () => page.text(".watchlist");
  await until("the watchlist", async () => (await list()).includes(AT_48));
  for (const how of ["hold", "fail"]) {
    await disturb([how, "candles.*tf=D"]);
    await back();
    await until("the earlier time", async () => (await page.text(".clock")).includes("19:47:00"));
    await wait(100);
    assert.equal((await list()).includes(AT_48), false, `${how}: ${await list()}`);
    assert.equal(await has(".day-range"), false, "nor the range of that day");
    await release();
    if (how === "fail") break;
    await until("the earlier price", async () => (await list()).includes(AT_47));
    await forward();
    await until("the later price", async () => (await list()).includes(AT_48));
  }
  assert.deepEqual(page.errors, []);
});

test("dragging: the money is always about the price where the line is", async () => {
  await openSession("EUR_USD", NOW, { tf: "15m", speed: 10, step: "1m" }, open);
  const id = (await memory()).replay;
  await post(`/api/sessions/${id}/orders`, { place: "market", side: "buy", lots: 1, stop_loss: { pips: 10 }, target: { pips: 60 } });
  await post(`/api/sessions/${id}/orders`, { place: "limit", side: "sell", price: 1.0745, lots: 1, stop_loss: { pips: 10 } });
  await page.reload();
  await until("the lines", () => has('[data-line="stop-1"]'));
  await wait(300);
  const placeOf = (line) => page.run(`(() => { const b = document.querySelector('[data-line="${line}"]').getBoundingClientRect(); return b.y + b.height / 2; })()`);

  // At full speed, with a step under way whose answer is late.
  await disturb();
  await playPause();
  await until("some steps", async () => (await session()).now > NOW + 180);
  await disturb(["hold", "/move"], ["hold", "preview"], ["hold", "/orders"]);
  await wait(200);
  const y = await placeOf("stop-1");
  const before = (await trades()).account.positions[0].stop_loss;
  await page.dragDown(1200, y, y + 60, async () => {
    assert.equal(await label("stop-1").then((text) => text.includes("$")), false, `${await label("stop-1")} has no answer yet`);
    await release();
    await until("the money at this price", async () => (await label("stop-1")).includes("$"));
    const shown = await label("stop-1");
    await page.run("window.shown = " + JSON.stringify(shown));
  });
  await until("a changed stop", async () => (await trades()).account.positions[0].stop_loss < before);
  const [p] = (await trades()).account.positions;
  const shown = await page.run("window.shown");
  assert.ok(shown.includes(`${money(p.at_stop.profit, true)} ·`), `${shown} is not ${p.at_stop.profit}`);
  await until("its label", async () => (await label("stop-1")).includes(`${money(p.at_stop.profit, true)} ·`));
  assert.ok(await has('[title^="Play"]'), "paused");

  // The price of a waiting order, which its stop loss depends on too.
  for (const name of ["price-2", "stop-2"]) assert.ok((await label(name)).includes("$"), `${name} is on screen: ${await label(name)}`);
  await disturb(["hold", "/orders"]);
  const line = await placeOf("price-2");
  await page.dragDown(1200, line, line + 20, async () => {
    for (const name of ["price-2", "stop-2"]) assert.equal((await label(name)).includes("$"), false, `${name}: ${await label(name)}`);
    assert.ok((await label("stop-1")).includes("$"), "the other trade has nothing to do with it");
    await release();
    await until("both again", async () => (await label("price-2")).includes("$") && (await label("stop-2")).includes("$"));
  });
  await until("a moved order", async () => (await trades()).account.orders[0].price < 1.0745);
  assert.deepEqual(page.errors, []);
});

test("a step size of your own", async () => {
  await openSession("EUR_USD", NOW, { tf: "4h" }, open);
  const typed = '.replay-menu input[aria-label="Own step size"]';
  const type = async (text) => {
    if (!(await has(typed))) await press('.replay-menu [title="Step size"]');
    await setInput("Own step size", text);
    await page.run(`document.querySelector('${typed}').focus()`);
    await page.key("Enter");
  };
  for (const [text, reason] of [["4h", "smaller than 4h"], ["0", "Use 1 to 1440 minutes"], ["x", "Use 1 to 1440 minutes"]]) {
    await type(text);
    assert.ok((await page.text(".replay-menu .menu"))?.includes(reason), `${text}: ${await page.text(".replay-menu .menu")}`);
  }
  await type("7");
  assert.equal(await has(typed), false, "closed");
  assert.equal(await page.text('.replay-menu [title="Step size"]'), "7m");
  await forward();
  await until("the end of its candle", async () => (await session()).now === at("2024-02-14T13:52Z"));
  await forward();
  await until("seven minutes more", async () => (await session()).now === at("2024-02-14T13:59Z"));
  assert.equal((await memory()).step, "7m");
  assert.deepEqual(page.errors, []);
});

test("a click while a step is under way doesn't trade at the price after it", async () => {
  await openSession("EUR_USD", NOW, { tf: "1m", panel: true, size: { value: "100", unit: "risk" } }, open);
  const id = (await memory()).replay;
  const positions = async () => (await trades(id)).account.positions;
  await disturb();
  await press(".quotes .buy");
  await setInput("Stop loss", "20");
  await until("the preview", async () => (await page.text(".place")).includes("lots"));
  /** Does something while the answer to a step is on its way. */
  const during = async (what) => {
    const { now } = await session();
    await disturb(["hold", "/move"]);
    await forward();
    await until("the step on the server", async () => (await session()).now > now);
    await what();
    await release();
    await until("the step on screen", async () => (await page.text(".clock")).includes(new Date(((await session()).now + 6 * 3600) * 1000).toISOString().slice(11, 19)));
    await wait(300);
  };
  await during(() => press(".place"));
  assert.deepEqual(await positions(), [], "it was approved for another price");
  assert.ok((await page.text(".order-window .refused"))?.includes("moved on"), await page.text(".order-window"));
  // Looked at again, it goes through.
  await until("the new preview", async () => !(await page.run(`document.querySelector(".place").disabled`)));
  await press(".place");
  await until("a position", async () => (await positions()).length === 1);

  await during(() => press('[title="Close position 1"]'));
  assert.equal((await positions()).length, 1, "the same for closing");
  assert.ok((await problem())?.includes("moved on"), await problem());
  const { stop_loss } = (await positions())[0];
  await during(() => press(".trade-panel button", "Break-even"));
  assert.equal((await positions())[0].stop_loss, stop_loss, "and for changing");
  await press('[title="Close position 1"]');
  await until("no position", async () => (await positions()).length === 0);
  // Steps themselves are about no price, so all of them count.
  const { now } = await session();
  await disturb(["hold", "/move"]);
  for (let i = 0; i < 3; i++) await forward();
  await release();
  await until("three steps", async () => (await session()).now === now + 180);
  assert.deepEqual(page.errors, []);
});

test("what is approved is what the server executes, whatever is still waiting for its turn", async () => {
  await openSession("EUR_USD", NOW, { tf: "1m", panel: true, size: { value: "100", unit: "risk" } }, open);
  await disturb();
  await press(".quotes .buy");
  await setInput("Stop loss", "20");
  const ready = () => until("the preview", async () => !(await page.run(`document.querySelector(".place").disabled`)) && !(await has(".outcome .old")));
  let placed = 0;
  for (const waiting of [0, 1, 3]) {
    await ready();
    const approved = (await page.run("net.orders")).findLast((o) => o.preview);
    const text = await page.text(".place");
    await disturb(["hold", "/move"]);
    for (let i = 0; i < waiting; i++) await forward();
    const count = (await page.run("net.orders")).filter((o) => !o.preview).length;
    await press(".place");
    await release();
    await until("the end of the steps", async () => (await page.text(".clock")).includes(new Date(((await session()).now + 6 * 3600) * 1000).toISOString().slice(11, 19)));
    await wait(300);
    const sent = (await page.run("net.orders")).filter((o) => !o.preview).slice(count);
    if (!waiting) {
      assert.equal(sent.length, 1, text);
      assert.deepEqual([sent[0].status, sent[0].revision], [200, approved.revision]);
      const lots = (it) => it.answer.account.positions.at(-1);
      assert.deepEqual(lots(sent[0]), lots(approved), "the same position as in the preview");
      placed++;
      await press(".quotes .buy");
      await setInput("Stop loss", "20");
    } else assert.deepEqual(sent, [], `nothing is executed after ${waiting} steps that weren't there yet`);
    assert.equal((await trades()).account.positions.length, placed);
  }
  assert.deepEqual(page.errors, []);
});

test("a late step of one session never reaches the chart of another", async () => {
  const other = await post("/api/sessions", { name: "Other", symbol: "EUR_USD", start: NOW });
  await openSession("EUR_USD", NOW - 60, { tf: "4h", step: "15m" }, open);
  const { id } = await session();
  for (const how of ["hold", "fail"]) {
    await disturb(["hold", `sessions/${id}/move`, "step"], [how, `sessions/${other.id}/candles`]);
    const log = await page.record();
    await pickInBar("Step size", "Auto");
    await forward();
    await until("the end of the candle", async () => (await ask(`/api/sessions/${id}`)).now === at("2024-02-14T14:00Z"));
    await press('[title="Sessions"]');
    await until("the list", () => has(`[data-session="${other.id}"]`));
    await press(`[data-session="${other.id}"] .pick`, "Open");
    await until("the other session", async () => (await memory()).replay === other.id);
    await until("its question", async () => (await requests()).some((r) => r.includes(`sessions/${other.id}/candles`)));
    // Whatever the legend says from here on, also for a moment.
    await away();
    await page.run(`(() => {
      window.legends = [];
      const look = () => legends.push(document.querySelector(".legend").innerText);
      window.looking?.disconnect();
      (window.looking = new MutationObserver(look)).observe(document.querySelector(".legend"), { subtree: true, childList: true, characterData: true });
    })()`);
    // Only the step's answer comes now. The candles of the other one are still missing.
    await release("step");
    await wait(300);
    const [whole] = (await ask(`/api/candles?symbol=EUR_USD&tf=4h&before=${NOW}&limit=1`)).candles;
    await away();
    assert.ok(!(await legend()).includes(ohlc(whole)), `${how}: ${await legend()}`);
    await release();
    await page.shortcut("KeyR", ALT);
    await until("its own candle", async () => (await closing()) === AT_47);
    assert.ok(!(await page.run("legends")).some((text) => text.includes(ohlc(whole))), how);
    page.stopRecording();
    // The other one was at its time all along, and no answer about it says more.
    let checked = 0;
    for (const { url, answer } of log) {
      if (!url.includes(`sessions/${other.id}/candles`)) continue;
      const found = await answer?.catch(() => undefined);
      if (!found) continue;
      const [last] = found.candles.slice(-1);
      assert.ok(found.now === NOW && last[0] < NOW && last[4] === Number(AT_47), `${url}: ${last}`);
      checked++;
    }
    assert.ok(checked, "an answer about the other session");
    if (how === "fail") break;
    await ask(`/api/sessions/${id}`);
    await post(`/api/sessions/${id}/move`, { to: NOW - 60 });
    await press('[title="Sessions"]');
    await until("the list", () => has(`[data-session="${id}"]`));
    await press(`[data-session="${id}"] .pick`, "Open");
    await until("the first again", async () => (await memory()).replay === id && (await page.text(".clock")).includes("19:46:00"));
    await wait(300);
  }
  assert.deepEqual(page.errors, []);
});

test("results from after the replay time are hidden at once, and another tab's never come", async () => {
  const made = await openSession("EUR_USD", NOW, { tf: "1m", panel: true }, open);
  const path = `/api/sessions/${made.id}`;
  const panel = () => page.text(".bottom-panel");
  await post(`${path}/orders`, { place: "market", side: "buy", lots: 1 });
  await post(`${path}/move`, { step: "15m" });
  const { revision } = await post(`${path}/orders`, { close: "all" });
  await page.reload();
  await until("the panel", () => has('[role="tab"]'));
  await press('[role="tab"]', "Trades");
  await until("the trade", () => has('[data-trade="1"]'));
  assert.ok((await page.run(`document.querySelector("[download]").href`)).includes(`revision=${revision}`));
  await disturb(["fail", "/results"]);
  await back();
  await until("the question", () => has('[aria-label="Undo trades"]'));
  await press('[aria-label="Undo trades"] button', "Go back");
  await until("the earlier time", async () => (await session()).now < NOW + 780);
  await wait(200);
  assert.equal(await has('[data-trade="1"]'), false, "the exit hasn't happened yet");
  assert.ok(!(await panel()).includes("Trades 1"), await panel());
  assert.equal(await has("[download]"), false);
  await release();

  // Another tab closes a trade later on. This one asks about its own time and then shows how things are.
  await post(`${path}/move`, { to: NOW, undo: true });
  await post(`${path}/orders`, { place: "market", side: "buy", lots: 1 });
  await page.reload();
  await until("the panel", () => has('[role="tab"]'));
  await disturb(["hold", "/results"]);
  await post(`${path}/move`, { step: "15m" });
  await post(`${path}/orders`, { close: "all" });
  const log = await page.record();
  await press('[role="tab"]', "Trades");
  // Something that makes it ask again.
  await press(".clock");
  await press(".timezone .menu button", "Tokyo");
  await wait(300);
  assert.ok((await page.text(".clock")).includes("22:47:00"), "nothing is known yet");
  await release();
  await until("the time of the other tab", async () => (await page.text(".clock")).includes(new Date(((await session()).now + 9 * 3600) * 1000).toISOString().slice(11, 19)));
  await until("its trade", () => has('[data-trade="1"]'));
  page.stopRecording();
  const asked = log.filter((e) => e.url.includes("/results"));
  assert.ok(asked.length && asked.every((e) => e.url.includes("revision=")), "it says which time it shows");
  onlyRefusals();
});

test("results are of the time on screen, also when the next step comes at once", async () => {
  const { id } = await openSession("EUR_USD", NOW, { tf: "1m", panel: true }, open);
  await post(`/api/sessions/${id}/orders`, { place: "market", side: "buy", lots: 1 });
  await page.reload();
  await until("the panel", () => has('[role="tab"]'));
  await press('[role="tab"]', "Results");
  const shown = () => page.text(".trade-panel");
  await until("the results", async () => (await shown())?.includes("Maximum drawdown"));
  await disturb(["late", "/results"]);
  // With a trade open, every step asks for the equity.
  await forward();
  await until("the first step", async () => (await page.text(".clock")).includes("19:48:00"));
  // The server makes the second one while the question about the first is on its way.
  await disturb(["late", "/results"], ["hold", "/move"]);
  await forward();
  await wait(500);
  await release();
  await until("two steps", async () => (await page.text(".clock")).includes("19:49:00"));
  const { drawdown } = await ask(`/api/sessions/${id}/results`);
  await until("the drawdown of then", async () => (await shown())?.includes(`Maximum drawdown ${money(drawdown)}`));
  assert.deepEqual(page.errors, [], "nothing was refused");
});

test("nothing is asked without its session while a replay opens, also not by indicators and drawings", async () => {
  for (const how of ["hold", "fail"]) {
    await open({ tf: "1m", place: { ...HERE, time: at("2024-02-14T14:20Z") } }, "1m");
    await disturb([how, "sessions/\\d+/candles"]);
    await startAtDate();
    await until("the clock", async () => (await page.text(".clock")).includes("Wed 14 Feb '24 19:47:00"));
    await press('[title="Indicators"]');
    await press(".indicator-window .list button", "FX SPEEDRUNNER");
    await press(".indicator-window .list button", "Moving Average Simple").catch(() => {});
    await page.key("Escape");
    await wait(500);
    const log = await requests();
    const since = log.slice(log.indexOf("POST /api/sessions"));
    const { id } = await session();
    const asked = since.filter((r) => /indicators|places/.test(r));
    assert.ok(asked.every((r) => r.includes(`session=${id}`)), `${how}: ${asked}`);
    await release();
    await page.shortcut("KeyR", ALT);
    await until("the candles", async () => (await closing()) === AT_47);
    await until("indicators of the session", async () => (await requests()).some((r) => r.includes("/api/indicators") && r.includes(`session=${id}`)));
  }
  assert.deepEqual(page.errors, []);
});

test("after going back, nothing of a later preview is there for even a moment", async () => {
  await openSession("EUR_USD", NOW, { tf: "1m", panel: true, size: { value: "100", unit: "risk" } }, open);
  await disturb();
  await press(".quotes .buy");
  await setInput("Stop loss", "20");
  const ready = () => until("the preview", async () => (await has(".outcome > div")) && !(await has(".outcome .old")));
  await ready();
  // Forward the last one stays until the next one is here, so that nothing flickers.
  await disturb(["hold", "/orders"]);
  await forward();
  await until("the step", async () => (await page.text(".clock")).includes("19:48:00"));
  assert.ok(await has(".outcome .old"));
  await release();
  await ready();
  await disturb(["hold", "/orders"]);
  await page.run(`(() => {
    window.wrong = [];
    new MutationObserver(() => {
      if (document.querySelector(".clock").innerText.includes("19:47:00") && document.querySelector(".outcome .old")) wrong.push(document.querySelector(".outcome").textContent);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  })()`);
  await back();
  await until("the time before", async () => (await page.text(".clock")).includes("19:47:00"));
  assert.deepEqual([await page.run("wrong"), await has(".outcome > div")], [[], false]);
  await release();
  await ready();
  assert.deepEqual(page.errors, []);
});
