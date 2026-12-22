// What the tests of Step 4 share.
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { start, until } from "./browser.mjs";

export const ALT = 1;
export const SHIFT = 8;
export const JUNE = { time: Date.parse("2024-06-12T14:07Z") / 1000, offset: 0, spacing: 6 };

export let app, page;
before(async () => void ({ page } = app = await start()));
after(() => app?.close());

export const shows = (tf = "4h") => until(`the ${tf} candles`, async () => (await page.text(".legend"))?.includes(`· ${tf} O`));
/** Without the countdown, unless a test is about it, because that changes every second while the newest candle runs. */
export async function open(memory = {}, tf, countdown = false) {
  page.errors.length = 0;
  const changes = Object.fromEntries(["setup", "light", "dark"].map((theme) => [theme, countdown ? {} : { showCountdown: false }]));
  await page.fresh(app.url, { changes, ...memory });
  await shows(tf);
  // The first picture must not be of a chart that is still moving to its place.
  let last;
  await until("a chart that stands still", async () => {
    const now = await page.chart();
    const still = now === last;
    last = now;
    return still;
  });
}
export const press = async (selector, text = "") => {
  const found = await page.run(`(() => {
    const it = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.innerText.includes(${JSON.stringify(text)}));
    it?.click();
    return !!it;
  })()`);
  assert.ok(found, `${selector} ${text} is there`);
};
export const pickType = async (name) => {
  await press(".chart-types .tool");
  await page.run(`[...document.querySelectorAll(".chart-types .menu button")].find((b) => b.innerText.trim() === ${JSON.stringify(name)}).click()`);
};
export const pickZone = async (name) => (await press(".clock"), await press(".timezone .menu button", name));
export const pickAxis = async (name) => (await press(".corner"), await press(".price-menu .menu button", name));
export const pickTheme = async (name) => (await press('[title="Settings"]'), await press(".themes button", name), await page.key("Escape"));
export const setInput = (name, value) =>
  page.run(`(() => {
    const it = document.querySelector('[aria-label="${name}"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(it, "${value}");
    it.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);

/** The candles under the mouse at the left, in the middle and at the right. */
export async function inView() {
  const seen = [];
  for (const x of [200, 900, 1700]) {
    await page.move(x, 500);
    seen.push(await page.text(".legend"));
  }
  await page.move(900, 19);
  return seen;
}
/** The chart is drawn the same way again after a reload. */
export async function survives(what, tf) {
  await page.move(900, 19);
  const before = await page.chart();
  await page.reload();
  await shows(tf);
  await until(`${what} after a reload`, async () => (await page.chart()) === before);
}
