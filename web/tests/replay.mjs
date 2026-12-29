// What the tests of Step 7 share.
import { until } from "./browser.mjs";
import { app, page, press, SHIFT } from "./looks.mjs";
import { source } from "./source.mjs";

const { price } = await source("format.ts");

export const at = (text) => Date.parse(text) / 1000;
export const ask = async (path) => (await fetch(`${app.url}${path}`)).json();
export const deleteDrawings = (symbol, drawings) => ({
  symbol,
  base: Object.fromEntries(drawings.map((d) => [d.id, d])),
  ids: drawings.map((d) => d.id),
});
export const memory = () => page.run(`JSON.parse(localStorage.getItem("chronex"))`);
export const ohlc = ([, o, h, l, c], decimals = 5) =>
  ["O", "H", "L", "C"].map((name, i) => name + price([o, h, l, c][i], decimals)).join(" ");
export const legend = () => page.text(".legend");
export const session = async () => ask(`/api/sessions/${(await memory()).replay}`);
export const has = (selector) => page.run(`!!document.querySelector(${JSON.stringify(selector)})`);

export const forward = () => page.shortcut("ArrowRight", SHIFT);
export const back = () => page.shortcut("ArrowLeft", SHIFT);
export const playPause = () => page.shortcut("ArrowDown", SHIFT);
export const pickInBar = async (title, name) => {
  await press(`.replay-menu [title="${title}"]`);
  await page.run(`[...document.querySelectorAll(".replay-menu .menu button")].find((b) => b.innerText.trim() === ${JSON.stringify(name)}).click()`);
};

/**
 * Tells whether a candle is one that could be seen at a time: its high, low and close must come from minutes that were
 * over by then. Good for the 5000 minutes before `end`.
 */
export async function knowable(symbol, end) {
  const { candles } = await ask(`/api/candles?symbol=${symbol}&tf=1m&before=${end}&limit=5000`);
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  const fits = (candle, now) => {
    const past = candles.filter(([time]) => time >= candle[0] && time + 60 <= now);
    if (!past.length || candle[0] < candles[0][0]) return false;
    const [high, low] = [Math.max(...past.map((m) => m[2])), Math.min(...past.map((m) => m[3]))];
    return close(candle[2], high) && close(candle[3], low) && close(candle[4], past.at(-1)[4]);
  };
  return Object.assign(fits, { minutes: candles });
}

/** Makes a session on the server and opens the page in it. */
export async function openSession(symbol, start, more, openPage) {
  const made = await (
    await fetch(`${app.url}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Test", symbol, start }),
    })
  ).json();
  await openPage({ symbol, replay: made.id, ...more }, more.tf);
  await until("the replay bar", () => has('[title="Step forward (Shift+Right)"]'));
  return made;
}
