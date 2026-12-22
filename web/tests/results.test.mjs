// Step 11: results, the trade list and the session list, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, open, press, setInput, shows } from "./looks.mjs";
import { ask, at, forward, has, knowable, memory, openSession, session } from "./replay.mjs";
import { source } from "./source.mjs";

const { crosshairTime, money, percent, r } = await source("format.ts");
const { shifted } = await source("zones.ts");
const ZONE = "Etc/GMT-6";
const START = at("2024-06-12T13:47Z");
const panel = () => page.text(".trade-panel");
const tab = (name) => press('[role="tab"]', name);
const post = async (path, body) => {
  const reply = await fetch(`${app.url}/api/sessions/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await reply.json();
  assert.ok(reply.ok, JSON.stringify(answer));
  return answer;
};
const type = (name, value) =>
  page.run(`(() => {
    const it = document.querySelector('[aria-label="${name}"]');
    it.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(it, ${JSON.stringify(value)});
    it.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
/** With PICTURES=folder the screens are kept, to look at. */
const picture = async (name) => process.env.PICTURES && writeFileSync(`${process.env.PICTURES}/${name}.png`, await page.picture());

/** Three trades over some days, made on the server. */
async function traded() {
  const made = await (await fetch(`${app.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Three trades", symbol: "EUR_USD", start: START, commission: 7 }),
  })).json();
  const { id } = made;
  await post(`${id}/orders`, { place: "market", side: "buy", lots: 0.5, stop_loss: { pips: 20 } });
  await post(`${id}/orders`, { place: "market", side: "sell", lots: 0.2 });
  await post(`${id}/move`, { to: START + 7200 });
  await post(`${id}/orders`, { close: "all" });
  await post(`${id}/move`, { to: START + 86400 });
  await post(`${id}/orders`, { place: "market", side: "sell", lots: 1, stop_loss: { pips: 30 } });
  await post(`${id}/orders`, { close: 3, lots: 0.4 });
  await post(`${id}/move`, { to: START + 86400 + 1800 });
  await post(`${id}/orders`, { close: "all" });
  for (const days of [20, 30]) await post(`${id}/move`, { to: START + days * 86400 });
  return id;
}

test("results without trades are dashes, never NaN", async () => {
  await openSession("EUR_USD", START, { tf: "15m", panel: true }, open);
  await tab("Trades");
  await until("no trades", async () => (await panel()) === "No closed trades yet");
  assert.equal(await has("[download]"), false, "nothing to export");
  await tab("Results");
  await until("the statistics", async () => (await panel())?.includes("Win rate —"));
  const text = await panel();
  for (const part of ["Net profit $0.00", "Return 0.0%", "Trades 0", "Profit factor —", "Average R —", "Largest loss —", "Maximum drawdown —"]) assert.ok(text.includes(part), `${part}: ${text}`);
  assert.doesNotMatch(await page.run("document.body.innerHTML"), /NaN|Infinity/);
  assert.deepEqual(page.errors, []);
});

test("statistics add up, notes stay, and an old trade shows without moving the clock", async () => {
  const id = await traded();
  await open({ symbol: "EUR_USD", replay: id, tf: "15m", panel: true, zone: ZONE }, "15m");
  const query = `zone=${ZONE}&asia=09:00&london=08:00&new_york=08:00`;
  const results = await ask(`/api/sessions/${id}/results?${query}`);
  const { account, now } = await ask(`/api/sessions/${id}/account`);
  assert.equal(results.trades.length, 3, "the two parts of the third are one trade");
  const sum = results.trades.reduce((sum, t) => sum + t.profit, 0);
  assert.ok(Math.abs(sum - results.statistics.net) < 1e-6 && Math.abs(10000 + sum - account.balance) < 1e-6);
  assert.ok(Math.abs(results.curve.at(-1)[1] - account.balance) < 1e-6);

  await tab("Results");
  await until("the statistics", async () => (await panel())?.includes("Trades 3"));
  const text = await panel();
  const { statistics: s } = results;
  for (const part of [`Net profit ${money(s.net, true)}`, `Win rate ${percent(s.win_rate)}`, `Average R ${r(s.average_r)}`, `Maximum drawdown ${money(results.drawdown)}`, "Long 1", "Short 2", "New York 3", "Wednesday 2", "Thursday 1", "19:00 3", "No tag 3", "swap is not counted"])
    assert.ok(text.includes(part), `${part}: ${text}`);
  const [cx, cy] = await page.run(`(() => { const b = document.querySelector(".curve svg").getBoundingClientRect(); return [b.x + 2, b.y + 60]; })()`);
  await page.move(cx, cy);
  assert.ok((await page.text(".curve .tip")).includes("$10,000.00"));
  await picture("results");

  await tab("Trades");
  await until("the trades", () => has('[data-trade="3"]'));
  assert.equal(await page.run(`document.querySelector(".trades tbody tr").dataset.trade`), "3", "newest first");
  for (const t of results.trades) assert.ok((await page.text(`[data-trade="${t.id}"]`)).includes(money(t.profit, true)));
  await type("Note of trade 1", 'Too early, "again"');
  await page.key("Enter");
  await until("a saved note", async () => (await ask(`/api/sessions/${id}/results`)).trades.some((t) => t.note === 'Too early, "again"'));
  await type("Tags of trade 1", "news,  A+ , news");
  await page.key("Enter");
  await until("the tags as they were saved", () => page.run(`document.querySelector('[aria-label="Tags of trade 1"]').value === "news, A+"`));
  await type("Note of trade 2", "not this");
  await page.key("Escape");
  await page.run("document.activeElement.blur()");

  const log = await page.record();
  const first = results.trades.find((t) => t.id === 1);
  await press('[data-trade="1"] td:nth-child(3)');
  await until("its candle in the middle", async () => {
    const [x, y] = await page.run(`(() => { const b = document.querySelector(".chart .canvas td:nth-child(2)").getBoundingClientRect(); return [b.x + b.width / 2, b.y + 200]; })()`);
    await page.move(x, y);
    const middle = first.opened - 60 - ((first.opened - 60) % 900);
    const { candles } = await ask(`/api/sessions/${id}/candles?tf=15m&limit=1&before=${middle + 1}`);
    return (await page.text(".legend")).includes(`C${candles[0][4].toFixed(5)}`);
  });
  await picture("trades");
  assert.equal((await session()).now, now, "the clock stays");
  assert.ok(log.length > 0);
  for (const { url, answer } of log) {
    assert.doesNotMatch(url, /\/move|\/api\/candles/);
    const body = await answer;
    for (const candle of body.candles ?? []) assert.ok(candle[0] < now, `${url} has nothing after now`);
  }
  // Scrolling on from there still ends at now.
  const newest = (await ask(`/api/sessions/${id}/candles?tf=15m&limit=1`)).candles[0];
  assert.ok(newest[0] < now);
  page.stopRecording();

  await page.reload();
  await until("the panel", () => has('[role="tab"]'));
  await tab("Trades");
  await until("the note", () => page.run(`document.querySelector('[aria-label="Note of trade 1"]')?.value === 'Too early, "again"'`));
  assert.equal(await page.run(`document.querySelector('[aria-label="Note of trade 2"]').value`), "", "Escape saves nothing");
  assert.equal((await session()).now, now);

  const reply = await fetch(await page.run(`document.querySelector("[download]").href`));
  assert.equal(reply.headers.get("content-disposition"), 'attachment; filename="Three_trades.csv"');
  const lines = (await reply.text()).trim().split("\r\n");
  assert.equal(lines.length, 4);
  const profit = lines[0].split(",").indexOf("Profit");
  const total = lines.slice(1).reduce((sum, line) => sum + Number(line.split(",")[profit]), 0);
  assert.ok(Math.abs(total - s.net) < 0.02, `${total}`);
  assert.ok(lines.some((line) => line.endsWith(',news; A+,"Too early, ""again"""')));
  assert.deepEqual(page.errors, []);
});

test("an open trade counts in the equity curve and the drawdown, at every step", async () => {
  const { id } = await openSession("EUR_USD", START, { tf: "15m", panel: true, zone: ZONE }, open);
  await post(`${id}/orders`, { place: "market", side: "buy", lots: 5 });
  await page.reload();
  await until("the panel", () => has('[role="tab"]'));
  await tab("Results");
  const shown = async (what) => {
    const results = await ask(`/api/sessions/${id}/results`);
    const { account } = await ask(`/api/sessions/${id}/account`);
    assert.ok(Math.abs(results.equity.at(-1)[1] - account.equity) < 1e-6, "it ends with what it is worth now");
    const wanted = [`Maximum drawdown ${money(results.drawdown)}`, "Net profit $0.00", "Trades 0", "count open trades too"];
    const missing = async () => ((text) => wanted.filter((part) => !text.includes(part)))(await panel());
    await until(what, async () => !(await missing()).length).catch(async () => assert.deepEqual(await missing(), [], what));
    return results.drawdown;
  };
  const falls = [await shown("the spread")];
  for (let i = 0; i < 8; i++) {
    await forward();
    await until("the step", async () => (await session()).now === START + (i * 15 + 13) * 60);
    falls.push(await shown(`step ${i}`));
  }
  assert.ok(falls.at(-1) > falls[0], `${falls}`);
  await picture("open-trade");
  assert.deepEqual(page.errors, []);
});

test("showing an old trade gives away nothing of the candles that aren't over", async () => {
  const id = await traded();
  // 14:34, in the middle of a candle of every interval below.
  const now = START + 86400 + 47 * 60;
  await post(`${id}/move`, { to: now, undo: true });
  const fits = await knowable("EUR_USD", now + 86400);
  await open({ symbol: "EUR_USD", replay: id, tf: "15m", panel: true, zone: ZONE }, "15m");
  await tab("Trades");
  await until("the trades", () => has('[data-trade="1"]'));
  const log = await page.record();
  for (const tf of ["15m", "4h", "D", "1h"]) {
    await press(".intervals > button", tf);
    await shows(tf === "D" ? "1D" : tf);
    for (const trade of [1, 2]) {
      await press(`[data-trade="${trade}"] td:nth-child(3)`);
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  // Some never get one, because the page didn't want them any more.
  await new Promise((done) => setTimeout(done, 500));
  page.stopRecording();
  let checked = 0;
  for (const { url, answer } of log) {
    const body = await answer?.catch(() => undefined);
    if (!body?.candles?.length || body.more_after) continue;
    assert.ok(fits(body.candles.at(-1), now), `${url}: ${body.candles.at(-1)} isn't what could be seen at ${now}`);
    checked++;
  }
  assert.ok(checked >= 4, `${checked} answers checked`);
  assert.deepEqual(page.errors, []);
});

test("sessions: new with its own balance, rename, open another, delete", async () => {
  await open({ symbol: "EUR_USD", tf: "15m", zone: ZONE }, "15m");
  const list = () => page.text(".session-list");
  await press('[title="Sessions"]');
  await until("the earlier sessions", async () => (await list())?.includes("Three trades"));
  await setInput("Name", "Gold in June");
  await page.run(`(() => {
    const it = document.querySelector('[aria-label="Symbol"]');
    it.value = "XAU_USD";
    it.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await setInput("Start date", "2024-06-13");
  await setInput("Start time", "14:00");
  for (const [name, value] of [["Balance, $", "2500"], ["Commission, $ per lot", "7"], ["Slippage, pips", "0.2"]]) await setInput(name, value);
  await press(".session-list .pick", "New session");
  await until("the new session", async () => (await page.text(".legend"))?.startsWith("Gold") && (await page.text(".account"))?.includes("$2,500.00"));
  assert.equal(await has(".session-list"), false);
  const gold = await session();
  assert.deepEqual([gold.name, gold.symbol, gold.now, gold.balance, gold.commission, gold.slippage], ["Gold in June", "XAU_USD", at("2024-06-13T08:00Z"), 2500, 7, 0.2]);

  await press('[title="Sessions"]');
  const row = `[data-session="${gold.id}"]`;
  await until("the list", () => has(`${row}.active`));
  assert.ok((await page.text(row)).includes(crosshairTime(shifted(gold.now, ZONE)).replace(/\s+/g, " ")));
  await picture("sessions");
  await press(`${row} .pick`, "Rename");
  await setInput("New name", "Gold, again");
  await press(`${row} .pick`, "Save");
  await until("the new name", async () => (await page.text(row)).startsWith("Gold, again"));

  // Another one while this is open, on the other symbol.
  const other = (await ask("/api/sessions")).find((s) => s.name === "Three trades");
  await press(`[data-session="${other.id}"] .pick`, "Open");
  await until("the other session", async () => (await page.text(".legend"))?.startsWith("Euro") && (await memory()).replay === other.id);
  assert.equal((await session()).now, other.now, "at its own time");
  await until("its balance", async () => (await page.text(".account")).includes(money((await ask(`/api/sessions/${other.id}/account`)).account.balance)));

  // Deleting asks first, and the open one is closed.
  await press('[title="Sessions"]');
  const mine = `[data-session="${other.id}"]`;
  await until("the list", () => has(mine));
  await press(`${mine} .pick`, "Delete");
  await press(`${mine} .pick`, "Keep");
  assert.ok((await ask("/api/sessions")).some((s) => s.id === other.id));
  await press(`${mine} .pick`, "Delete");
  await press(`${mine} .pick`, "Yes, delete");
  await until("it to be gone", async () => !(await has(mine)));
  assert.ok(!(await ask("/api/sessions")).some((s) => s.id === other.id));
  assert.equal(await has(".replay-bar"), false);
  await page.key("Escape");
  assert.equal(await has(".session-list"), false);
  assert.deepEqual(page.errors, []);
});

test("a note and tags written right after each other are both saved, and never for another trade", async () => {
  const id = await traded();
  await open({ symbol: "EUR_USD", replay: id, tf: "15m", panel: true, zone: ZONE }, "15m");
  await tab("Trades");
  await until("the trades", () => has('[data-trade="3"]'));
  // Every answer takes a while.
  await page.run(`(() => { const real = window.fetch; window.fetch = async (path, how) => {
    if (how?.method && path.includes("/notes/")) await (window.held ?? new Promise((done) => setTimeout(done, 300)));
    return real(path, how);
  }; })()`);
  await type("Note of trade 1", "too early");
  await page.key("Enter");
  await type("Tags of trade 1", "news");
  await page.key("Enter");
  const first = async () => (await ask(`/api/sessions/${id}/results`)).trades.find((t) => t.id === 1);
  await until("the tags", async () => (await first()).tags.length);
  const { note, tags } = await first();
  assert.deepEqual([note, tags], ["too early", ["news"]]);
  // Before the next one arrives, another tab undoes everything and trades again.
  await page.run(`void (window.held = new Promise((done) => (window.letGo = done)))`);
  await type("Note of trade 1", "about the old one");
  await page.key("Enter");
  await post(`${id}/move`, { to: START - 60, undo: true });
  await post(`${id}/orders`, { place: "market", side: "buy", lots: 1 });
  await post(`${id}/orders`, { close: "all" });
  await page.run("letGo()");
  await until("the reason", async () => (await page.text(".refused"))?.includes("undone"));
  assert.equal((await first()).note, "");
  assert.ok(page.errors.splice(0).every((error) => error.includes("412")));
});
