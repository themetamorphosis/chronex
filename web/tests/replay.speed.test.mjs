// Step 7: ten updates per second for a minute on 1m, without a stutter or a skipped candle. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { page, open } from "./looks.mjs";
import { ask, at, has, ohlc, openSession, playPause, session } from "./replay.mjs";

test("10 updates per second for one minute on 1m", async () => {
  const start = at("2024-06-12T13:00Z");
  await openSession("EUR_USD", start, { tf: "1m", speed: 10, watchlist: true, place: { time: null, offset: 20, spacing: 2 } }, open);
  const log = await page.record();
  // When the chart itself was drawn with something new: the legend changes in the same frame.
  await page.run(`(() => {
    window.updates = [];
    window.frames = [];
    new MutationObserver(() => updates.push(performance.now())).observe(document.querySelector(".clock"), { subtree: true, characterData: true, childList: true });
    const frame = (t) => (frames.push(t), requestAnimationFrame(frame));
    requestAnimationFrame(frame);
  })()`);
  await playPause();
  await new Promise((done) => setTimeout(done, 60_000));
  await playPause();
  await until("a pause", () => has('[title^="Play"]'));
  await until("all answers", () => log.every((e) => e.done));
  const { updates, frames } = await page.run("({ updates, frames })");
  page.stopRecording();

  const gaps = (list) => list.slice(1).map((t, i) => t - list[i]);
  const [slowest, longest] = [Math.max(...gaps(updates)), Math.max(...gaps(frames.filter((t) => t >= updates[0] && t <= updates.at(-1))))];
  console.log(`${updates.length} updates, at most ${Math.round(slowest)} ms apart; longest frame ${Math.round(longest)} ms`);
  assert.ok(updates.length >= 590 && updates.length <= 601, `${updates.length} updates in a minute`);
  assert.ok(slowest < 200, `${slowest} ms between two updates`);
  assert.ok(longest < 100, `a frame took ${longest} ms`);

  // Every minute came exactly once, and all of them are on the chart.
  const { now } = await session();
  const { candles } = await ask(`/api/candles?symbol=EUR_USD&tf=1m&before=${now}&limit=5000`);
  const played = candles.filter(([time]) => time >= start);
  const nows = await Promise.all(log.filter((e) => e.url.endsWith("/move")).map(async (e) => (await e.answer).now));
  assert.deepEqual(nows, played.map(([time]) => time + 60));
  const { left, width } = await page.run(`(({ left, width }) => ({ left, width }))(document.querySelector(".canvas canvas").getBoundingClientRect())`);
  // The newest is 20 candles of 2 pixels from the right edge. Moved inside the page, which is much quicker.
  const right = Math.round(left + width - 1 - 20 * 2 - 1);
  await page.move(right, 400);
  const legends = await page.run(`(async () => {
    const seen = [];
    const target = document.elementFromPoint(${right}, 400);
    for (let i = 0; i < ${played.length}; i++) {
      target.dispatchEvent(new MouseEvent("mousemove", { clientX: ${right} - i * 2, clientY: 400, bubbles: true, view: window }));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      seen.push(document.querySelector(".legend").innerText.replace(/\\s+/g, " "));
    }
    return seen;
  })()`);
  legends.forEach((text, i) => assert.ok(text.includes(ohlc(played.at(-1 - i))), `candle ${i} from the newest: ${text}`));
  assert.deepEqual(page.errors, []);
});
