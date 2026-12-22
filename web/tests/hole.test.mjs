// Scrolling a replay over a week without prices, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { start, until } from "./browser.mjs";

const at = (text) => Date.parse(text) / 1000;
/** Minutes up to Friday 2 February 2024, 21:59, and from Sunday the 11th at 22:00 on. */
const [EARLY, LATE] = [9000, 9000];
const times = [
  ...Array.from({ length: EARLY }, (_, i) => at("2024-02-02T21:59Z") - (EARLY - 1 - i) * 60),
  ...Array.from({ length: LATE }, (_, i) => at("2024-02-11T22:00Z") + i * 60),
];
const LAST = times.length - 1;

let app, page, history;
before(async () => {
  history = mkdtempSync(join(tmpdir(), "chronex-history-"));
  // Every minute is 0.00001 higher than the one before, so its price says which one it is.
  for (const [name, base] of [["EUR_USD", 1], ["XAU_USD", 2000]]) {
    const lines = times.map((time, i) => {
      const [bid, ask] = [0, 2].map((more) => (base + (i + more) / 1e5).toFixed(name === "EUR_USD" ? 5 : 3));
      return [time, bid, bid, bid, bid, ask, ask, ask, ask, 1].join(",");
    });
    writeFileSync(join(history, `${name}_M1.csv.gz`), gzipSync(`time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume\n${lines.join("\n")}\n`));
  }
  ({ page } = app = await start(history));
});
after(async () => {
  await app?.close();
  rmSync(history, { recursive: true, force: true });
});

test("every minute on both sides of a missing week is on the chart, once", async () => {
  const made = await fetch(`${app.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Hole", symbol: "EUR_USD", start: times[LAST - 10] }),
  });
  const { id, now } = await made.json();
  const newest = times.indexOf(now - 60);
  const spacing = 0.5;
  // So far back that the candles after the hole aren't loaded yet.
  await page.fresh(app.url, { symbol: "EUR_USD", replay: id, tf: "1m", place: { time: times[2000], offset: 0, spacing } });
  await until("the candles", async () => (await page.text(".legend"))?.includes("1m O"));
  const candleAt = async (x) => {
    await page.move(x, 500);
    return Math.round((Number((await page.text(".legend")).match(/ C([\d.]+)/)[1]) - 1) * 1e5) - 1;
  };
  const [FROM, TO] = [300, 1700];
  let [last, drags] = [0, 0];
  while (last < newest) {
    const first = await candleAt(FROM);
    for (let x = FROM; x <= TO; x += 50) {
      const [found, expected] = [await candleAt(x), Math.min(first + (x - FROM) / spacing, newest)];
      assert.ok(Math.abs(found - expected) <= 2, `minute ${found} instead of ${expected} at ${x}`);
    }
    last = await candleAt(TO);
    if (last < newest) await page.drag(TO, FROM, 500, 100);
    assert.ok(++drags < 15, `still at ${last} of ${newest}`);
  }
  assert.deepEqual(page.errors, []);
});
