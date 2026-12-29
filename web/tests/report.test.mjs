// Step 19: the report page, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { until } from "./browser.mjs";
import { app, open, page, press, SHIFT } from "./looks.mjs";
import { ask, at, has, knowable, session } from "./replay.mjs";
import { manyTrades, post } from "./report.mjs";
import { source } from "./source.mjs";

const format = await source("format.ts");
const model = await source("report/model.ts");
const ZONE = "Etc/GMT-6";
const folder = mkdtempSync(join(tmpdir(), "chronex-report-"));
after(() => rmSync(folder, { recursive: true, force: true }));
/** With PICTURES=folder the screens are kept, to look at. */
const keep = (name, content) => process.env.PICTURES && writeFileSync(`${process.env.PICTURES}/${name}`, content);
const picture = async (name) => process.env.PICTURES && keep(`${name}.png`, await page.picture());
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const results = (id) => ask(`/api/sessions/${id}/results?zone=${ZONE}&asia=09:00&london=08:00&new_york=08:00`);
const words = () => page.text(".report .hero");
const chip = () => page.text(".report .chip");
const mark = (kind, value) => `.report [data-kind="${kind}"][data-value="${value}"]`;
const click = (selector) => page.run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
const rows = () => page.run(`[...document.querySelectorAll(".trade-list button")].map((b) => Number(b.dataset.row))`);

/** Opens the report of a session, without waiting for numbers that run, unless `moving`. */
async function openReport(id, more = {}, moving = false) {
  await page.prefer("prefers-reduced-motion", moving ? "no-preference" : "reduce");
  await open({ symbol: "EUR_USD", replay: id, tf: "1h", panel: true, zone: ZONE, ...more }, "1h");
  await press('[role="tab"]', "Results");
  await until("the button", () => has(".open-report"));
  await press(".open-report");
  await until("the report", () => has(".report .hero"));
  await until("the candles of the trade", () => has(".report .lens svg"));
}
/** From now on files are kept in the page instead of being downloaded. */
const catchFiles = () =>
  page.run(`(() => {
    window.files = [];
    const make = URL.createObjectURL.bind(URL);
    let blob;
    URL.createObjectURL = (b) => ((blob = b), make(b));
    HTMLAnchorElement.prototype.click = function () { window.files.push({ name: this.download, blob }); };
  })()`);
const caught = async (n = 1) => {
  await until("the file", () => page.run(`window.files.length >= ${n}`), 20000);
  return { name: await page.run(`window.files[${n - 1}].name`), text: () => page.run(`window.files[${n - 1}].blob.text()`), size: await page.run(`window.files[${n - 1}].blob.size`) };
};

let many;
const theMany = async () => (many ??= await manyTrades({ name: "Spring <2025> & 1% risk", start: at("2025-01-06T07:00Z"), count: 60, apart: 30 }));

test("without a closed trade there is no report to open", async () => {
  const { id } = await post("", { name: "Empty", symbol: "EUR_USD", start: at("2025-01-06T07:00Z") });
  await open({ symbol: "EUR_USD", replay: id, tf: "1h", panel: true, zone: ZONE }, "1h");
  await press('[role="tab"]', "Results");
  await until("the statistics", async () => (await page.text(".trade-panel"))?.includes("Win rate"));
  assert.equal(await has(".open-report"), false);
  assert.deepEqual(page.errors, []);
});

test("it says what the server counted, and every filter adds up", async () => {
  const id = await theMany();
  const { statistics: s, drawdown_part, trades, splits } = await results(id);
  assert.equal(s.trades, 60);
  const all = model.placed({ results: { trades }, balance: 10000, zone: ZONE });
  // The report counts any choice of trades itself, so it must count as the server does.
  const same = (own, server, what) => {
    const pairs = [[own.net, server.net], [own.rate, server.win_rate], [own.factor, server.profit_factor], [own.r, server.average_r], [own.expectancy, server.expectancy], [own.best, server.largest_win], [own.worst, server.largest_loss], [own.time, server.average_time], [own.trades, server.trades], [own.wins, server.wins], [own.losses, server.losses], [own.winningRun, server.winning_run], [own.losingRun, server.losing_run]];
    pairs.forEach(([a, b], i) => assert.ok(a === b || Math.abs(a - b) < 1e-6, `${what} ${i}: ${a} and ${b}`));
  };
  same(model.count(all), s, "all");
  const kinds = { Side: "side", Session: "session", Weekday: "weekday", Hour: "hour", Tag: "tag" };
  for (const { name, groups } of splits)
    for (const group of groups) {
      const value = { Side: { Long: "buy", Short: "sell" }[group.name], Weekday: String(model.DAYS.indexOf(group.name)), Hour: String(parseInt(group.name)) }[name] ?? group.name;
      same(model.count(all.filter((t) => model.fits(t, { kind: kinds[name], value }))), group.statistics, `${name} ${group.name}`);
    }

  await openReport(id);
  const text = await words();
  for (const part of ["Spring <2025> & 1% risk, EURUSD", format.percent(s.net / 10000, true), format.percent(s.win_rate), format.price(s.profit_factor, 2), format.percent(drawdown_part), format.r(s.average_r), format.money(s.largest_win, true), `${s.wins} won`, `${s.losses} lost`, `${s.winning_run} won, ${s.losing_run} lost`, "in 60 trades"]) assert.ok(text.includes(part), `${part}: ${text}`);
  assert.equal(await page.run(`document.querySelector(".report .net svg").getAttribute("aria-label")`), format.money(s.net, true));
  assert.equal(await page.run(`document.querySelectorAll(".report .bricks .mark").length`), 60);
  assert.doesNotMatch(await page.run(`document.querySelector(".report").innerHTML`), /NaN|Infinity|undefined/);
  await picture("report-top");

  for (const [kind, value] of [["side", "sell"], ["session", "London"], ["tag", "news"], ["tag", "No tag"], ["weekday", "2"], ["hour", String(all[7].hour)], ["cell", model.cellOf(all[3])], ["month", String(all[9].month)]]) {
    const pick = { kind, value };
    const chosen = all.filter((t) => model.fits(t, pick));
    await click(mark(kind, value));
    await until(`${kind} ${value}`, async () => (await chip()) === model.nameOf(pick));
    assert.deepEqual(await rows(), chosen.map((t) => t.id));
    assert.equal(await page.run(`document.querySelector(".report .net svg").getAttribute("aria-label")`), format.money(model.net(chosen), true), `${kind} ${value}`);
    assert.ok((await words()).includes("Needs all trades"));
    assert.equal(await page.run(`document.querySelectorAll(".report .bricks .mark:not(.faded)").length`), chosen.length);
  }
  await picture("report-filter");
  await page.key("Escape");
  await until("all of them", async () => !(await has(".report .chip")));
  assert.equal((await rows()).length, 60);
  await click(mark("side", "buy"));
  await click(mark("side", "buy"));
  assert.equal(await has(".report .chip"), false, "the same again lets go");
  assert.deepEqual(page.errors, []);
});

test("one trade: its candles, its levels, and the next one", async () => {
  const id = await theMany();
  const { trades } = await results(id);
  await openReport(id);
  const head = () => page.text(".viewer h2");
  for (const t of [trades[4], trades[31]]) {
    await click(`.trade-list [data-row="${t.id}"]`);
    await until(`trade ${t.id}`, async () => (await head()).startsWith(`Trade ${t.id}: ${t.side === "buy" ? "long" : "short"}, ${format.r(t.r)}, ${format.money(t.profit, true)}`));
    await until("its candles", () => has(".lens svg"));
    const lens = await page.text(".lens");
    for (const price of [t.entry, t.first_stop, t.target]) assert.ok(lens.includes(format.price(price, 5)), `${price}: ${lens}`);
  }
  assert.ok((await page.text(".trade-note")) === trades[31].note && trades[31].note.includes("<close>"), "a note is only text");
  await press('.viewer [title="Next trade"]');
  await until("the next", async () => (await head()).startsWith(`Trade ${trades[32].id}:`));
  await press('.viewer [title="Previous trade"]');
  await until("back", async () => (await head()).startsWith(`Trade ${trades[31].id}:`));
  // A click on a brick shows that trade.
  await click(`.bricks [data-trade="${trades[0].id}"]`);
  await until("the first", async () => (await head()).startsWith(`Trade ${trades[0].id}:`));
  await page.run(`document.querySelector(".report").scrollTo(0, 0)`);
  const [x, y] = await page.run(`(() => { const b = document.querySelector('.bricks [data-trade="${trades[0].id}"]').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  await page.move(x, y);
  assert.ok((await page.text(".report-tip")).includes(`Best ${format.r(trades[0].best.r)}, worst ${format.r(trades[0].worst.r)}`));
  assert.deepEqual(page.errors, []);
});

test("nothing from after the replay time is in it, on screen or in the file", async () => {
  // 14:34, in the middle of a candle of every interval but 1m, right after a trade.
  const start = at("2024-06-12T13:47Z");
  const { id } = await post("", { name: "Now", symbol: "EUR_USD", start });
  await post(`/${id}/orders`, { place: "market", side: "buy", lots: 0.5, stop_loss: { pips: 200 } });
  await post(`/${id}/orders`, { place: "market", side: "sell", lots: 1, stop_loss: { pips: 250 } });
  const now = start + 86400 + 47 * 60;
  await post(`/${id}/move`, { to: now - 1800 });
  await post(`/${id}/orders`, { close: 1 });
  await post(`/${id}/move`, { to: now - 120 });
  await post(`/${id}/orders`, { close: 2, lots: 0.4 });
  await post(`/${id}/move`, { to: now });
  const fits = await knowable("EUR_USD", now + 86400);
  await openReport(id);
  await until("what is open", async () => (await page.run(`document.querySelector(".report").innerText`)).includes("still open") || (await press('.viewer [title="Next trade"]').then(() => false)));
  await catchFiles();
  await press(".report .save > button");
  await press(".save-menu button", "Web page");
  const file = await caught();
  const saved = JSON.parse(/<script id="report-data" type="application\/json">(.*?)<\/script>/s.exec(await file.text())[1]);
  const around = Object.values(saved.around);
  assert.equal(around.length, 2);
  for (const { tf, candles } of around) {
    assert.ok(candles.length > 20);
    assert.ok(fits(candles.at(-1), now), `${tf}: ${candles.at(-1)} isn't what could be seen at ${now}`);
  }
  assert.equal((await session()).now, now, "the clock stands still");
  assert.deepEqual(page.errors, []);
});

test("keys and Back stay with the report, and the chart under it is as it was", async () => {
  const id = await theMany();
  await openReport(id);
  const { now } = await session();
  assert.equal(await page.run(`document.activeElement.classList.contains("report")`), true, "the keys that scroll move the report");
  for (const key of ["ArrowRight", "ArrowLeft", "ArrowDown"]) await page.shortcut(key, SHIFT);
  await page.key("5");
  await wait(300);
  assert.equal((await session()).now, now, "the replay doesn't step");
  assert.equal(await has(".interval-box"), false);
  await page.run(`document.querySelector(${JSON.stringify(mark("weekday", 1))}).focus()`);
  await page.key("Enter");
  await until("Monday", async () => (await chip()) === "Monday");
  await press(".report-bar [title]", "Chart");
  await until("the chart", async () => !(await has(".report")));
  assert.equal(await page.run(`document.getElementById("root").inert`), false);
  await press(".open-report");
  await until("the report", () => has(".report"));
  await page.run("history.back()");
  await until("the chart", async () => !(await has(".report")));
  await page.shortcut("ArrowRight", SHIFT);
  await until("a step", async () => (await session()).now > now);
  assert.deepEqual(page.errors, []);
});

test("the numbers run and every part draws itself, once, when it is reached", async () => {
  const id = await theMany();
  const { statistics: s } = await results(id);
  await openReport(id, {}, true);
  await until("the whole number", async () => (await page.run(`document.querySelector(".report .net svg").getAttribute("aria-label")`)) === format.money(s.net, true));
  const states = () => page.run(`[...document.querySelectorAll(".report-panel")].map((p) => (p.classList.contains("waiting") ? "w" : p.classList.contains("entering") ? "e" : "-")).join("")`);
  assert.match(await states(), /^[e-][e-].*w$/, "the last isn't reached yet");
  const seen = new Set();
  const height = await page.run(`document.querySelector(".report").scrollHeight`);
  for (let y = 0; y < height; y += 500) {
    await page.run(`document.querySelector(".report").scrollTo(0, ${y})`);
    await wait(150);
    [...(await states())].forEach((state, i) => state === "e" && seen.add(i));
  }
  assert.ok(seen.size >= 6, `${[...seen]}`);
  await until("everything there", async () => (await states()) === "--------");
  await page.run(`document.querySelector(".report").scrollTo(0, 0)`);
  await wait(300);
  assert.equal(await states(), "--------", "not again");
  assert.deepEqual(page.errors, []);
});

test("on paper everything is drawn at once, also what was never reached", async () => {
  const id = await theMany();
  await openReport(id, {}, true);
  const pdf = await page.pdf();
  keep("report.pdf", pdf);
  const pages = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g).length;
  assert.ok(pages >= 3 && pages <= 7, `${pages} pages`);
  assert.equal(await page.run(`document.querySelectorAll(".report .waiting, .report .on-paper").length`), 0);
  assert.equal(await page.run(`document.querySelector(".report").classList.contains("on-paper")`), false, "back on the screen");
  await page.prefer("prefers-reduced-motion", "reduce");
  assert.deepEqual(page.errors, []);
});

test("Save gives the trades and a page that works on its own, and can be saved again", async () => {
  const id = await theMany();
  const { statistics: s, trades } = await results(id);
  await openReport(id);
  await catchFiles();
  await press(".report .save > button");
  await picture("report-save");
  await press(".save-menu button", "Trades");
  const table = await caught(1);
  assert.equal(table.name, "Spring_2025_1_risk.csv");
  const csv = await table.text();
  assert.equal(csv.trim().split("\r\n").length, 61);
  await press(".report .save > button");
  await press(".save-menu button", "Web page");
  const file = await caught(2);
  assert.equal(file.name, "Spring_2025_1_risk_report.html");
  const html = await file.text();
  const path = join(folder, "saved.html");
  writeFileSync(path, html);
  keep("saved.html", html);

  const log = await page.record();
  await page.open(`file://${path}`);
  await until("the saved report", () => page.run(`location.protocol === "file:" && !!document.querySelector(".report .lens svg")`).catch(() => false), 10000);
  assert.equal(await page.run("document.title"), "Spring <2025> & 1% risk, EURUSD");
  assert.equal(await page.run(`document.querySelector(".report .net svg").getAttribute("aria-label")`), format.money(s.net, true));
  assert.equal(await has('.report-bar [title="Back to the chart"]'), false, "there is no chart to go back to");
  await click(mark("side", "sell"));
  const shorts = trades.filter((t) => t.side === "sell");
  await until("the shorts", async () => (await rows()).length === shorts.length);
  await click(`.trade-list [data-row="${shorts[2].id}"]`);
  await until("one of them", async () => (await page.text(".viewer h2")).startsWith(`Trade ${shorts[2].id}:`) && (await has(".lens svg")));
  await picture("report-saved");
  await catchFiles();
  await press(".report .save > button");
  await press(".save-menu button", "Trades");
  assert.equal(await (await caught(1)).text(), csv);
  await press(".report .save > button");
  await press(".save-menu button", "Web page");
  const again = await (await caught(2)).text();
  const inside = (page) => /<script id="report-data" type="application\/json">(.*?)<\/script>/s.exec(page)[1];
  assert.equal(inside(again), inside(html));
  assert.equal(again.length > html.length * 0.98 && again.length < html.length * 1.02, true);
  assert.equal(log.length, 0, "it asks nothing of anyone");
  page.stopRecording();
  assert.deepEqual(page.errors, []);
});

test("Share makes a picture without money unless asked, and copies it", async () => {
  const id = await theMany();
  await openReport(id);
  await press(".report-bar .share");
  await until("the card", () => has(".share-card[open]"));
  await picture("report-share");
  const print = () => page.run(`(async () => { const c = document.querySelector(".share-card canvas"); const b = await crypto.subtle.digest("SHA-1", c.getContext("2d").getImageData(0, 0, c.width, c.height).data); return [...new Uint8Array(b)].join(); })()`);
  assert.deepEqual(await page.run(`[...document.querySelectorAll(".share-options input")].map((i) => i.checked)`), [false, true, false]);
  const seen = new Set([await print()]);
  for (const name of ["money amounts", "session name", "Light"]) {
    await press(".share-options label", name);
    await until(`another picture for ${name}`, async () => !seen.has(await print()));
    seen.add(await print());
  }
  await picture("report-share-light");
  await catchFiles();
  await press(".share-options .go", "Download picture");
  const file = await caught();
  assert.equal(file.name, "Spring_2025_1_risk.png");
  assert.deepEqual(await page.run(`createImageBitmap(window.files[0].blob).then((b) => [b.width, b.height])`), [2400, 1350]);
  await page.allow("clipboardReadWrite", "clipboardSanitizedWrite");
  // By a real click: a browser copies only for someone who is in its window.
  const [x, y] = await page.run(`(() => { const b = document.querySelector(".share-options .go").getBoundingClientRect(); return [b.x + 20, b.y + 10]; })()`);
  await page.click(x, y);
  await until("it copied", async () => (await page.text(".share-options .go")) === "Copied");
  assert.deepEqual(await page.run(`navigator.clipboard.read().then((all) => all[0].types)`), ["image/png"]);
  await press(".share-options .go", "Close");
  await until("no card", async () => !(await has(".share-card")));
  assert.ok(await has(".report"));
  assert.deepEqual(page.errors, []);
});

test("gold over more than a year, on narrow screens and in every theme", async () => {
  const id = await manyTrades({ name: "Gold, a long one", symbol: "XAU_USD", start: at("2023-03-01T07:00Z"), count: 45, apart: 400, balance: 25000 });
  const { statistics: s, trades } = await results(id);
  assert.ok(trades.at(-1).closed - trades[0].opened > 300 * 86400);
  for (const theme of ["dark", "light", "setup"]) {
    await openReport(id, { symbol: "XAU_USD", theme });
    assert.ok(await has(".report .years"), "whole months instead of days");
    assert.equal(await page.run(`document.querySelectorAll(".report .years button").length`), new Set(model.placed({ results: { trades }, balance: 1, zone: ZONE }).map((t) => t.month)).size);
    assert.ok((await words()).includes(format.price(s.profit_factor, 2)));
    await picture(`report-gold-${theme}`);
    await page.run(`document.querySelector(".report").scrollTo(0, 900)`);
    await picture(`report-gold-${theme}-lower`);
  }
  try {
    for (const [width, height] of [[1366, 768], [1067, 800], [390, 844]]) {
      await page.size(width, height);
      await wait(200);
      assert.ok((await page.run(`(() => { const r = document.querySelector(".report"); return r.scrollWidth - r.clientWidth; })()`)) <= 0, `nothing sticks out at ${width}`);
      await page.run(`document.querySelector(".report").scrollTo(0, 0)`);
      await picture(`report-${width}`);
    }
    await page.run(`document.querySelector(".report").scrollTo(0, 900)`);
    await picture("report-390-lower");
  } finally {
    await page.size(1920, 1080);
  }
  assert.deepEqual(page.errors, []);
});

test("trades without a stop loss, and only winners", async () => {
  const { id } = await post("", { name: "x".repeat(120), symbol: "EUR_USD", start: at("2024-06-12T13:47Z") });
  await post(`/${id}/orders`, { place: "market", side: "buy", lots: 0.1 });
  await post(`/${id}/orders`, { place: "market", side: "sell", lots: 0.1 });
  for (let i = 0; i < 40; i++) {
    const { account } = await post(`/${id}/move`, { step: "15m" });
    const good = account.positions.find((p) => p.profit > 0);
    if (good) {
      await post(`/${id}/orders`, { close: good.id });
      break;
    }
  }
  const { statistics: s } = await results(id);
  assert.deepEqual([s.trades, s.wins, s.average_r, s.profit_factor], [1, 1, null, null]);
  await openReport(id);
  const text = await page.run(`document.querySelector(".report").innerText`);
  for (const part of ["No trade had a stop loss", "Day by day", "in 1 trade, on 12 Jun 2024"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(await page.run(`document.querySelector(".report").innerHTML`), /NaN|Infinity|undefined|null|\$-|>-\d/);
  await picture("report-one");
  await press(".report-bar .share");
  await until("the card", () => has(".share-card[open]"));
  await picture("report-one-share");
  assert.deepEqual(page.errors, []);
});

test("a note changed in another window refreshes both parts of the HTML export", async () => {
  const id = await manyTrades({ start: at("2025-01-06T07:00Z"), count: 3 });
  await openReport(id);
  await catchFiles();
  const note = "updated-during-report";
  const saved = await fetch(`${app.url}/api/sessions/${id}/notes/1`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, tags: [] }),
  });
  assert.ok(saved.ok);
  await press(".report .save > button");
  await press(".save-menu button", "Web page");
  const html = await (await caught()).text();
  const data = JSON.parse(html.match(/<script[^>]*id="report-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(data.data.results.trades[0].note, note);
  assert.ok(data.csv.text.includes(note));
});
