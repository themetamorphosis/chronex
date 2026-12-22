// Step 8: jumps, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, open, press, setInput } from "./looks.mjs";
import { ask, at, has, memory, openSession, pickInBar, session } from "./replay.mjs";

const clock = () => page.text(".clock");
const jump = (name) => pickInBar("Jump ahead", name);
const nowIs = (time, what) => until(what, async () => (await session()).now === time);
/** 2024-01-17 14:00 in the default timezone, UTC+6. */
const shows = (text) => until(`the clock at ${text}`, async () => (await clock()).includes(text));
/** Pixels in the colors of the session labels, along the top of the time axis. */
const labelPixels = async () => {
  const { at: pixel } = await page.pixels();
  let count = 0;
  for (let x = 60; x < 1800; x++)
    for (let y = 1013; y < 1023; y++) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(pixel(x, y).slice(i, i + 2), 16));
      if (Math.max(r, g, b) - Math.min(r, g, b) > 60) count++;
    }
  return count;
};

test("London and New York opens in January, July and between the clock changes", async () => {
  for (const [from, london, newYork] of [
    ["2024-01-16T22:30Z", "Wed 17 Jan '24 14:00:00", "Wed 17 Jan '24 19:00:00"],
    ["2024-07-16T22:30Z", "Wed 17 Jul '24 13:00:00", "Wed 17 Jul '24 18:00:00"],
    ["2024-03-12T22:30Z", "Wed 13 Mar '24 14:00:00", "Wed 13 Mar '24 18:00:00"],
    ["2024-03-19T22:30Z", "Wed 20 Mar '24 14:00:00", "Wed 20 Mar '24 18:00:00"],
  ]) {
    await openSession("EUR_USD", at(from), { tf: "15m" }, open);
    await jump("Next London session");
    await shows(london);
    await jump("Next New York session");
    await shows(newYork);
  }
  assert.deepEqual(page.errors, []);
});

test("next Asia session, next day, next week and to a date", async () => {
  await openSession("EUR_USD", at("2024-06-12T13:47Z"), { tf: "1h" }, open);
  await jump("Next Asia session");
  await nowIs(at("2024-06-13T00:00Z"), "Tokyo 09:00");
  await jump("Next day");
  await nowIs(at("2024-06-13T21:00Z"), "the end of Thursday");
  await jump("Next week");
  await nowIs(at("2024-06-14T21:00Z"), "the end of this week");
  await jump("To a date…");
  await until("the box", () => has(".go-to"));
  assert.equal(await page.run(`document.querySelector('[aria-label="Date"]').min`), "2024-06-15");
  await setInput("Date", "2024-07-03");
  await setInput("Time", "18:00");
  await press(".go-to button", "Jump");
  await nowIs(at("2024-07-03T12:00Z"), "the date");
  // The same day, but earlier: the date box allows it and the jump doesn't.
  await jump("To a date…");
  await until("the box", () => has(".go-to"));
  await setInput("Time", "01:00");
  await press(".go-to button", "Jump");
  await until("the refusal", async () => (await page.text(".problem"))?.includes("only go forward"));
  assert.equal((await session()).now, at("2024-07-03T12:00Z"));
  assert.deepEqual(page.errors, []);
});

test("to a price: reached, or said so without moving", async () => {
  const start = at("2024-06-12T13:47Z");
  const { id } = await openSession("EUR_USD", start, { tf: "5m" }, open);
  const toPrice = async (price, days) => {
    await jump("To a price…");
    await until("the box", () => has(".go-to"));
    await setInput("Price", price);
    await page.run(`(() => {
      const it = document.querySelector('[aria-label="Look ahead"]');
      it.value = "${days}";
      it.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await press(".go-to button", "Jump");
  };
  await page.move(900, 19);
  const before = await page.chart();
  await toPrice("2.5", 7);
  await until("the message", async () => (await page.text(".problem"))?.includes("did not reach 2.50000 within 7 days"));
  assert.equal((await session()).now, start);
  // The browser itself notes the refused call, and nothing else may be there.
  assert.equal(page.errors.length, 1);
  assert.match(page.errors.pop(), /400/);
  await page.move(900, 19);
  // The message lies over the chart, so it's hidden for the picture.
  await page.run(`document.querySelector(".problem").style.visibility = "hidden"`);
  assert.equal(await page.chart(), before, "nothing moved");

  const [candle] = (await ask(`/api/sessions/${id}/candles?tf=1m&limit=1`)).candles;
  const target = (candle[4] + 0.002).toFixed(5);
  await toPrice(target, 30);
  await until("a jump", async () => (await session()).now > start);
  await until("no message", async () => !(await has(".problem")));
  const [reached] = (await ask(`/api/sessions/${id}/candles?tf=1m&limit=1`)).candles;
  assert.ok(reached[2] >= Number(target), `${reached[2]} reaches ${target}`);
  assert.deepEqual(page.errors, []);
});

test("own start times, and labels on the time axis that can be switched off", async () => {
  await openSession("EUR_USD", at("2024-06-12T13:47Z"), { tf: "15m" }, open);
  await page.move(900, 19);
  const labelled = await labelPixels();
  assert.ok(labelled > 40, `labels are there: ${labelled} pixels`);
  await press('[title="Settings"]');
  await press(".settings label", "Session labels");
  await page.key("Escape");
  await page.move(900, 19);
  await until("no labels", async () => (await labelPixels()) === 0);
  await press('[title="Settings"]');
  await setInput("London starts", "09:30");
  await page.key("Escape");
  await page.reload();
  await until("the controls", () => has('[title="Jump ahead"]'));
  assert.deepEqual([(await memory()).labels, (await memory()).starts.london], [false, "09:30"]);
  await jump("Next London session");
  await nowIs(at("2024-06-13T08:30Z"), "09:30 in London");
  assert.deepEqual(page.errors, []);
});

test("longer intervals have no labels", async () => {
  await open({ tf: "4h" }, "4h");
  await page.move(900, 19);
  assert.equal(await labelPixels(), 0);
  assert.deepEqual(page.errors, []);
});
