// Step 7: replay on the chart, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, ALT, JUNE, open, press, setInput, shows } from "./looks.mjs";
import { ask, at, back, forward, has, legend, memory, ohlc, openSession, pickInBar, playPause, session } from "./replay.mjs";

const BLUE = "#2962ff";
const NOW = at("2024-06-12T13:47Z");
const button = '.replay-button > button';
const minutesUntil = async (symbol, end) => (await ask(`/api/candles?symbol=${symbol}&tf=1m&before=${end}&limit=5000`)).candles;
const newest = async (tf, id) => (await ask(`/api/sessions/${id}/candles?tf=${tf}&limit=1`)).candles[0];
const legendShows = (candle, what) => until(what, async () => (await legend()).includes(ohlc(candle)));
const away = () => page.move(900, 19);

test("the Replay button, the blue line, a click to start, then Continue or Start new", async () => {
  await open({ place: JUNE });
  await page.move(900, 400);
  const pointed = await legend();
  await press(button);
  await until("the bar", () => has(".replay-bar"));
  assert.equal(await has('[title^="Play"]'), false, "nothing to play yet");
  await page.move(900, 400);
  const { at: pixel } = await page.pixels();
  const line = [...Array(12)].map((_, i) => 894 + i).filter((x) => pixel(x, 800) === BLUE);
  assert.equal(line.length, 1, "one blue line at the mouse");
  assert.equal(pixel(line[0], 100), BLUE);
  assert.notEqual(await page.run(`document.querySelector(".legend").innerText`), "");

  await page.key("Escape");
  assert.equal(await has(".replay-bar"), false);
  await press(button);
  await until("the bar", () => has(".replay-bar"));
  await page.click(900, 400);
  await until("the session", async () => (await memory()).replay);
  await until("the controls", () => has('[title^="Play"]'));
  // The candle that was clicked is the last one that can be seen, and complete.
  await page.move(1500, 400);
  const values = (text) => text.match(/O\S+ H\S+ L\S+ C\S+/)[0];
  await until("the clicked candle last", async () => values(await legend()) === values(pointed));
  const first = await session();
  assert.equal(first.now % 14400, at("2024-06-12T17:00Z") % 14400, "at the end of a candle");

  await forward();
  await until("a step", async () => (await session()).now > first.now);
  const { now } = await session();
  await press(button);
  await until("a closed replay", async () => !(await has(".replay-bar")));
  assert.equal((await memory()).replay, undefined);
  await press(button);
  await until("the question", () => has(".replay-button .menu"));
  await press(".replay-button .menu button", "Continue");
  await until("the controls", () => has('[title^="Play"]'));
  const again = await session();
  assert.deepEqual([again.id, again.now], [first.id, now]);
  await press('[title="Close replay"]');
  await press(button);
  await until("the question", () => has(".replay-button .menu"));
  await press(".replay-button .menu button", "Start new");
  await until("the bar", () => has(".replay-bar"));
  // Within half a second of the first click the chart would take it for a double click.
  await new Promise((done) => setTimeout(done, 500));
  await page.click(700, 400);
  await until("a second session", async () => ((await memory()).replay ?? first.id) !== first.id);
  assert.deepEqual(page.errors, []);
});

test("Select date, First available day, Random bar and Replay from here", async () => {
  await open({ place: JUNE });
  const [{ first, last }] = await ask("/api/symbols");
  const startWith = async (name) => {
    await press(button);
    await until("the bar or the question", async () => (await has(".replay-bar")) || (await has(".replay-button .menu")));
    if (await has(".replay-button .menu")) await press(".replay-button .menu button", "Start new");
    await pickInBar("Where to start", name);
  };
  const started = async () => {
    await until("the session", async () => (await memory()).replay);
    await until("the controls", () => has('[title^="Play"]'));
    return (await session()).now;
  };
  await startWith("Select date");
  await until("the date box", () => has(".go-to"));
  await setInput("Date", "2024-02-14");
  await setInput("Time", "19:47");
  await press(".go-to button", "Start");
  assert.equal(await started(), at("2024-02-14T13:47Z"));
  // A new start during the session moves the same session.
  const { replay } = await memory();
  await pickInBar("Where to start", "First available day");
  await until("the first day", async () => (await session()).now <= first + 86400);
  assert.equal((await memory()).replay, replay);
  await press('[title="Close replay"]');

  await startWith("Random bar");
  const random = await started();
  assert.ok(random > first && random < last);
  await press('[title="Close replay"]');

  await open({ place: JUNE });
  await page.move(900, 400);
  const pointed = await legend();
  await page.rightClick(900, 400);
  await press(".candle-menu button", "Replay from here");
  await started();
  await page.move(1500, 400);
  await until("that candle last", async () => (await legend()).split(" C")[0] === pointed.split(" C")[0]);
  assert.deepEqual(page.errors, []);
});

test("the last price is the same on every interval, and the last candle unfinished", async () => {
  const { id } = await openSession("EUR_USD", NOW, { tf: "1m", watchlist: true }, open);
  const last = (await minutesUntil("EUR_USD", NOW)).at(-1);
  const closing = ohlc(last).split(" ")[3];
  for (const tf of ["1m", "15m", "4h", "D"]) {
    await press(".intervals > button", tf);
    await shows(tf === "D" ? "1D" : tf);
    await away();
    const candle = await newest(tf, id);
    await legendShows(candle, `the newest ${tf} candle`);
    assert.ok((await legend()).includes(closing), `${closing} on ${tf}`);
    const [whole] = (await ask(`/api/candles?symbol=EUR_USD&tf=${tf}&before=${NOW}&limit=1`)).candles;
    if (tf !== "1m") assert.notDeepEqual(candle, whole, `${tf} isn't finished`);
    assert.equal((await session()).now, NOW);
  }
  await until("the watchlist", async () => (await page.text(".watchlist")).includes(closing.slice(1)));
  const gold = (await minutesUntil("XAU_USD", NOW)).at(-1);
  assert.ok((await page.text(".watchlist")).includes(ohlc(gold, 3).split(" C")[1]), "gold at the same time");
  assert.ok((await page.text(".clock")).startsWith("Wed 12 Jun '24 19:47:00"));
  assert.deepEqual(page.errors, []);
});

test("4h grows while stepping 15m, and stepping back undoes it", async () => {
  for (const type of ["candles", "heikin"]) {
    const { id } = await openSession("EUR_USD", at("2024-06-12T13:00Z"), { tf: "4h", type, changes: { setup: { showVolume: true } } }, open);
    await pickInBar("Step size", "15m");
    await away();
    const seen = [await legend()];
    const pictures = [await page.chart()];
    for (let i = 1; i <= 20; i++) {
      if (i === 1) await page.shortcut("Space", 2);
      else await forward();
      // 13:15 and so on.
      await until(`step ${i}`, async () => (await session()).now === at("2024-06-12T13:00Z") + i * 900);
      const candle = await newest("4h", id);
      if (type === "candles") await legendShows(candle, `the candle after step ${i}`);
      else await until(`step ${i} on screen`, async () => (await legend()) !== seen.at(-1));
      seen.push(await legend());
      pictures.push(await page.chart());
    }
    for (let i = 19; i >= 0; i--) {
      await back();
      await until(`back at ${i}`, async () => (await legend()) === seen[i]);
      assert.equal(await page.chart(), pictures[i], `${type}: the same picture at ${i}`);
    }
  }
  assert.deepEqual(page.errors, []);
});

test("nothing after now reaches the browser, also while switching interval during play", async () => {
  const { id, now: start } = await openSession("EUR_USD", NOW, { tf: "1m", watchlist: true, speed: 10, step: "1m" }, open);
  const log = await page.record();
  await playPause();
  for (let round = 0; round < 3; round++)
    for (const tf of ["15m", "4h", "D", "W", "5m", "1m"]) {
      await press(".intervals > button", tf);
      await new Promise((done) => setTimeout(done, round * 60 + 50));
    }
  // Also older candles, and ones around another date.
  await page.drag(300, 1500, 500, 100);
  await page.shortcut("KeyG", ALT);
  await until("the date box", () => has(".go-to"));
  assert.equal(await page.run(`document.querySelector('[aria-label="Date"]').max <= "2024-06-22"`), true, "the date box stops at now");
  await setInput("Date", "2024-05-14");
  await press(".go-to button", "Go to");
  await new Promise((done) => setTimeout(done, 500));
  await press(".ranges button", "5D");
  await new Promise((done) => setTimeout(done, 500));
  await playPause();
  await until("a pause", () => has('[title^="Play"]'));
  await until("all answers", () => log.every((entry) => entry.done));
  page.stopRecording();

  const moves = [];
  for (const entry of log.filter((e) => e.url.endsWith("/move"))) moves.push({ ...entry, now: (await entry.answer).now });
  assert.ok(moves.length > 20, `${moves.length} moves`);
  const end = moves.at(-1).now;
  const minutes = {};
  for (const symbol of ["EUR_USD", "XAU_USD"]) {
    // Enough for the week the test stays in.
    minutes[symbol] = [...(await minutesUntil(symbol, end - 5000 * 60)), ...(await minutesUntil(symbol, end))];
    minutes[symbol] = [...new Map(minutes[symbol].map((m) => [m[0], m])).values()].sort((a, b) => a[0] - b[0]);
  }
  /** Whether this last candle is one that could be seen at `now`. */
  const fits = (candle, symbol, now) => {
    const past = minutes[symbol].filter(([time]) => time >= candle[0] && time + 60 <= now);
    if (!past.length) return false;
    const [high, low] = [Math.max(...past.map((m) => m[2])), Math.min(...past.map((m) => m[3]))];
    const close = (a, b) => Math.abs(a - b) < 1e-9;
    return close(candle[2], high) && close(candle[3], low) && close(candle[4], past.at(-1)[4]);
  };
  let checked = 0;
  for (const entry of log) {
    const { pathname, searchParams } = new URL(entry.url);
    assert.ok([`/api/sessions/${id}/candles`, `/api/sessions/${id}/move`].includes(pathname), `${pathname} isn't the session's`);
    const answer = await entry.answer.catch(() => undefined);
    if (!answer?.candles) continue;
    const before = moves.filter((m) => m.done < entry.sent).at(-1)?.now ?? start;
    const nows = [before, ...moves.filter((m) => m.sent < entry.done && m.done > entry.sent).map((m) => m.now)];
    const last = answer.candles.at(-1);
    assert.ok(!last || last[0] + 60 <= Math.max(...nows), `${entry.url} has a candle after now`);
    if (!last || answer.more_after) continue;
    const symbol = searchParams.get("symbol") ?? "EUR_USD";
    assert.ok(nows.some((now) => fits(last, symbol, now)), `${entry.url}: ${last} was not to be seen at ${nows}`);
    checked++;
  }
  assert.ok(checked > 40, `${checked} answers checked`);
  assert.equal((await session()).now, end);
  assert.deepEqual(page.errors, []);
});

test("a reload stays in the replay and asks for nothing newer", async () => {
  const { id } = await openSession("XAU_USD", NOW, { tf: "15m" }, open);
  const log = await page.record();
  await page.reload();
  await shows("15m");
  page.stopRecording();
  assert.ok(log.length >= 3);
  for (const { url } of log) assert.ok(!url.includes("/api/candles"), url);
  assert.equal((await memory()).replay, id);
  assert.ok(await has(".symbol-button:disabled"));
  assert.deepEqual(page.errors, []);
});

test("scrolled back, the chart stays put while the clock moves", async () => {
  await openSession("EUR_USD", NOW, { tf: "5m" }, open);
  for (let i = 0; i < 3; i++) await page.drag(300, 1600, 500, 100);
  await page.move(900, 500);
  const seen = await legend();
  for (let i = 0; i < 3; i++) await forward();
  await until("three steps", async () => (await session()).now === at("2024-06-12T14:00Z"));
  await page.move(901, 500);
  assert.equal(await legend(), seen);
  for (let i = 0; i < 6; i++) await back();
  await until("six back", async () => (await session()).now === at("2024-06-12T13:30Z"));
  await page.move(900, 500);
  assert.equal(await legend(), seen);
  assert.deepEqual(page.errors, []);
});

test("at the end of the data playing stops", async () => {
  const [{ last }] = await ask("/api/symbols");
  await openSession("EUR_USD", last - 120, { tf: "1m", speed: 10 }, open);
  await playPause();
  await until("the end", async () => (await session()).now === last + 60);
  await until("a pause", () => has('[title^="Play"]'));
  await back();
  await until("a step back", async () => (await session()).now < last + 60);
  await press('[title="To the end of the data"]');
  await until("the end again", async () => (await session()).now === last + 60);
  assert.deepEqual(page.errors, []);
});

test("Ctrl+Space steps on tap, plays while held and stops on either key release or blur", async () => {
  const { now } = await openSession("EUR_USD", NOW, { tf: "1m", speed: 10 }, open);
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  await page.shortcut("Space", 2);
  await until("first step", async () => (await session()).now === now + 60);
  await wait(450);
  assert.equal((await session()).now, now + 60);
  for (const key of ["Space", "ControlLeft", "blur"]) {
    const start = (await session()).now;
    await page.run('document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }))');
    await until("continued playback", async () => (await session()).now >= start + 180);
    if (key === "blur") await page.run('window.dispatchEvent(new Event("blur"))');
    else await page.run(`document.dispatchEvent(new KeyboardEvent("keyup", { code: "${key}", ctrlKey: ${key === "Space"}, bubbles: true }))`);
    await until("paused", () => has('[title^="Play"]'));
    await wait(150);
    const paused = (await session()).now;
    await wait(350);
    assert.equal((await session()).now, paused, key);
  }
});
