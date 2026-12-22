// Step 3: older and newer candles load while scrolling, in a real browser. Run with `make verify`,
// which gives it one symbol at a time so that both can run at once.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until } from "./browser.mjs";
import { source } from "./source.mjs";

const { price } = await source("format.ts");
const [FROM, TO] = [300, 1700];
/** The chart starts moving after the first 9 pixels of a drag. */
const SLACK = 9;

let app, page;
before(async () => void ({ page } = app = await start()));
after(() => app?.close());

/** Every candle the server has, page by page, and where in the list each legend text is found. */
async function everything(symbol, tf, decimals) {
  let candles = [];
  for (let more = true, range = ""; more; range = `&before=${candles[0][0]}`) {
    const answer = await (await fetch(`${app.url}/api/candles?symbol=${symbol}&tf=${tf}&limit=5000${range}`)).json();
    candles = [...answer.candles, ...candles];
    more = answer.more_before;
  }
  const places = new Map();
  candles.forEach(([, o, h, l, c], i) => {
    const text = ["O", "H", "L", "C"].map((name, n) => name + price([o, h, l, c][n], decimals)).join(" ");
    places.set(text, [...(places.get(text) ?? []), i]);
  });
  return { candles, places };
}

/** Which candle is at x. Equal prices are told apart by which is closest to where it should be. */
async function candleAt(x, places, near) {
  await page.move(x, 500);
  const text = (await page.text(".legend")).match(/O\S+ H\S+ L\S+ C\S+/)[0];
  assert.ok(places.has(text), `the server doesn't have this candle: ${text}`);
  return places.get(text).reduce((best, i) => (Math.abs(i - near) < Math.abs(best - near) ? i : best));
}

const DECIMALS = { EUR_USD: 5, XAU_USD: 3 };
const symbols = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(DECIMALS);
for (const symbol of symbols)
  test(`${symbol}: two years back on 15m and forward again without a gap, repeat or jump`, async () => {
    const { candles, places } = await everything(symbol, "15m", DECIMALS[symbol]);
    // Zoomed far out: half a pixel for each candle, so one drag is about 2800 candles.
    const spacing = 0.5;
    await page.fresh(app.url, { symbol, tf: "15m", place: { time: null, offset: 0, spacing } });
    await until("the candles", async () => (await page.text(".legend"))?.includes("15m O"));
    const [width, slack] = [(TO - FROM) / spacing, SLACK / spacing];

    let right = await candleAt(TO, places, candles.length - 200);
    let left = await candleAt(FROM, places, right - width);
    const drag = async (from, to) => {
      const grabbed = from === FROM ? left : right;
      await page.drag(from, to, 500, 100);
      const now = await candleAt(to, places, grabbed);
      const moved = Math.abs(now - grabbed);
      assert.ok(moved <= slack + 2, `the grabbed candle is still under the mouse, not ${moved} candles away`);
      left = from === FROM ? await candleAt(FROM, places, now - width) : now;
      right = from === FROM ? now : await candleAt(TO, places, now + width);
      for (const part of [0.25, 0.5, 0.75, 1]) {
        const at = await candleAt(FROM + part * (TO - FROM), places, left + part * width);
        assert.ok(Math.abs(at - left - part * width) <= 1, `${at - left} candles instead of ${part * width}`);
      }
    };
    const twoYears = candles.at(-1)[0] - 2 * 365 * 86400;
    let drags = 0;
    while (candles[left][0] > twoYears) {
      await drag(FROM, TO);
      assert.ok(++drags < 40, "scrolling back gets there");
    }
    for (; drags > 1; drags--) await drag(TO, FROM);
    assert.ok(candles.length - right < 2 * width, "back at the newest candles");
    assert.deepEqual(page.errors, []);
  });
