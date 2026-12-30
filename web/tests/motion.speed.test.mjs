// Step 21: flicking and zooming with 20,000 candles of 1m, without a stutter. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { JUNE, open, page } from "./looks.mjs";

test("60 frames per second while gliding and zooming on 1m", async () => {
  await open({ tf: "1m", place: { ...JUNE, spacing: 2 } }, "1m");
  // Back and forth until as many candles are loaded as the app ever keeps.
  const log = await page.record();
  for (let i = 0; i < 14; i++) await page.drag(200, 1700, 500, 100);
  for (let i = 0; i < 8; i++) await page.drag(1700, 200, 500, 100);
  await until("all answers", () => log.every((e) => e.done));
  page.stopRecording();
  const frames = await page.run(`(async () => {
    const it = document.elementFromPoint(900, 500);
    const next = () => new Promise(requestAnimationFrame);
    const frames = [];
    let on = true;
    const count = (t) => { frames.push(t); if (on) requestAnimationFrame(count); };
    requestAnimationFrame(count);
    const mouse = (type, x, buttons) => it.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 500, button: 2, buttons, bubbles: true, cancelable: true, view: window }));
    for (let n = 0; n < 8; n++) {
      const way = n % 2 ? -1 : 1;
      mouse("mousedown", 900, 2);
      for (let i = 1; i <= 8; i++) { await next(); mouse("mousemove", 900 + way * i * 30, 2); }
      mouse("mouseup", 900 + way * 240, 0);
      for (let i = 0; i < 25; i++) await next();
      for (let i = 0; i < 3; i++) it.dispatchEvent(new WheelEvent("wheel", { deltaY: way * 120, clientX: 900, clientY: 500, ctrlKey: n % 4 > 1, bubbles: true, cancelable: true }));
      for (let i = 0; i < 20; i++) await next();
    }
    on = false;
    return frames;
  })()`);
  const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
  const average = gaps.reduce((a, b) => a + b) / gaps.length;
  console.log(`${gaps.length} frames, ${average.toFixed(1)} ms on average, 99 of 100 within ${gaps[Math.floor(gaps.length * 0.99)].toFixed(1)} ms, longest ${gaps.at(-1).toFixed(1)} ms`);
  assert.ok(average < 17.5, `${average} ms per frame`);
  assert.ok(gaps[Math.floor(gaps.length * 0.99)] < 34, "at most one frame in a hundred comes late");
  assert.deepEqual(page.errors, []);
});
