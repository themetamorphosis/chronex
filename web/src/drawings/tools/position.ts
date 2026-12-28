import type { Drawing, Market, Point, Tool } from "../model";
import { LONG, SHORT } from "../../icons";

/** How large a new one is, in pixels: its width, and from the entry to each side. */
const WIDTH = 140;
const HEIGHT = 80;
/** From a box to the text beside it. */
const ROOM = 14;
/** Of the entry on the price axis (measured in the user's screenshot, corrected like SPEC.md 1.1). */
const ENTRY = "#dbdbdb";

/** The points: the entry at the left edge, the target, the stop loss, and the right edge. */
const [LEFT, TARGET, STOP, RIGHT] = [0, 1, 2, 3] as const;

/** After the four original handles, each corner controls a time edge and a price level. */
const CORNERS = [[LEFT, TARGET], [RIGHT, TARGET], [LEFT, STOP], [RIGHT, STOP]] as const;

/** What it would bring. The account is in dollars, as both symbols are. */
export function figures({ points, style }: Pick<Drawing, "points" | "style">) {
  const [entry, target, stop] = points.map((p) => p.price);
  const [reward, loss] = [Math.abs(target - entry), Math.abs(stop - entry)];
  const account = style.account!;
  const units = (account * style.risk!) / 100 / loss;
  return { reward, loss, units, ratio: reward / loss, atTarget: account + units * reward, atStop: account - units * loss };
}

/**
 * How far the price is from the entry, or was when it touched the stop loss or target. Undefined if the candles for
 * that aren't loaded. What the price did before the drawing begins doesn't count, also not in the same candle. This only describes the drawing: real trades are worked out by the server.
 */
export function result(points: readonly Point[], long: boolean, { candles, newest, since }: Market) {
  const [entry, target, stop] = points.map((p) => p.price);
  const last = candles[candles.length - 1];
  if (last[0] !== newest || candles[0][0] > points[LEFT].time) return undefined;
  const sign = long ? 1 : -1;
  // The candle with the entry in it is the last one that starts before.
  const first = candles.findLastIndex(([time]) => time <= points[LEFT].time);
  const beginning = since && candles[first][0] < points[LEFT].time ? since(points[LEFT].time) : [candles[first]];
  if (!beginning) return undefined;
  const later = first + 1 - beginning.length;
  let entered = false;
  for (let i = 0; i + later < candles.length; i++) {
    const [time, , high, low] = i < beginning.length ? beginning[i] : candles[i + later];
    if (!entered && time > points[RIGHT].time) break;
    if (!entered) {
      // What came first inside this candle isn't known, so the outcome is looked for from the next one on.
      entered = low <= entry && high >= entry;
      continue;
    }
    // Both in one candle: the stop loss counts, as everywhere (SPEC.md 5.1).
    if (long ? low <= stop : high >= stop) return { closed: true, difference: (stop - entry) * sign };
    if (long ? high >= target : low <= target) return { closed: true, difference: (target - entry) * sign };
  }
  return { closed: false, difference: (last[4] - entry) * sign };
}

/** 1979.78 and 750, as TradingView writes them. */
const plain = (value: number, most: number) => value.toLocaleString("en-US", { maximumFractionDigits: most, useGrouping: false }).replace("-", "\u2212");

function position(long: boolean): Tool {
  const name = long ? "Long position" : "Short position";
  const sign = long ? 1 : -1;
  /** At least one step on the right side of the entry. */
  const beyond = (entry: number, price: number, side: number, decimals: number) =>
    Number((side > 0 ? Math.max(price, entry + 10 ** -decimals) : Math.min(price, entry - 10 ** -decimals)).toFixed(decimals));

  return {
    name: long ? "long-position" : "short-position",
    title: name,
    icon: long ? LONG : SHORT,
    points: 1,
    // The user's own colors (measured, corrected like SPEC.md 1.1).
    style: { fill: { color: "#ffffff", opacity: 100 }, stop: { color: "#808080", opacity: 20 }, account: 10_000, risk: 1 },
    side: long ? "buy" : "sell",
    make: (first, at, decimals) => {
      const [up, down, right] = [at(0, -HEIGHT).price, at(0, HEIGHT).price, at(WIDTH, 0).time];
      // On an axis that is upside down, up is a lower price.
      const [high, low] = [Math.max(up, down), Math.min(up, down)];
      const { time, price } = first;
      return [
        first,
        { time, price: beyond(price, long ? high : low, sign, decimals) },
        { time, price: beyond(price, long ? low : high, -sign, decimals) },
        { time: right, price },
      ];
    },
    labels: (points, style) => [
      { price: points[STOP].price, color: style.stop!.color },
      { price: points[LEFT].price, color: ENTRY },
      { price: points[TARGET].price, color: style.fill!.color },
    ],
    boxes: ([left, target, stop, right], style) => [
      { from: left, to: { x: right.x, y: target.y }, fill: style.fill! },
      { from: left, to: { x: right.x, y: stop.y }, fill: style.stop! },
    ],
    notes: ([left, target, stop, right], { points, style }, market) => {
      const { decimals } = market;
      const { reward, loss, units, ratio, atTarget, atStop } = figures({ points, style });
      const now = result(points, long, market);
      const side = (name: string, by: number, amount: number) =>
        `${name}: ${by.toFixed(decimals)} (${((by / points[LEFT].price) * 100).toFixed(3)}%) ${(by * 10 ** (decimals - 1)).toFixed(1)}, Amount: ${plain(amount, 2)}`;
      const pnl = now && `${now.closed ? "Closed" : "Open"} PnL: ${now.difference < 0 ? "\u2212" : ""}${Math.abs(now.difference).toFixed(decimals)}, `;
      const x = (left.x + right.x) / 2;
      const up = target.y < left.y;
      const beside = (y: number, above: boolean) => ({ at: { x, y: y + (above ? -ROOM : ROOM) }, above });
      return [
        { ...beside(target.y, up), lines: [side("Target", reward, atTarget)], color: style.fill!.color },
        {
          ...beside(left.y, up),
          lines: [`${pnl ?? ""}Qty: ${plain(units, units < 1000 ? 2 : 0)}`, `Risk/reward ratio: ${plain(ratio, 2)}`],
          color: (now && now.difference >= 0 ? style.fill! : style.stop!).color,
        },
        { ...beside(stop.y, !up), lines: [side("Stop", loss, atStop)], color: style.stop!.color },
      ];
    },
    handles: (pixels) => {
      const [left, target, stop, right] = pixels;
      const middle = (left.x + right.x) / 2;
      return [
        left,
        { x: middle, y: target.y, square: true, cursor: "ns-resize" },
        { x: middle, y: stop.y, square: true, cursor: "ns-resize" },
        { x: right.x, y: left.y, square: true, cursor: "ew-resize" },
        ...CORNERS.map(([edge, level]) => {
          const { x } = pixels[edge];
          const { y } = pixels[level];
          // The target can be on either side of the entry, including on an inverted axis.
          const cursor = (edge === LEFT) === (y < left.y) ? "nwse-resize" : "nesw-resize";
          return { x, y, cursor };
        }),
      ];
    },
    drag: (points, handle, to, decimals) => {
      const [left, target, stop, right] = points;
      const moved = [...points];
      const [edge, level] = CORNERS[handle - points.length] ?? [handle, handle];
      if (level === TARGET) moved[TARGET] = { ...target, price: beyond(left.price, to.price, sign, decimals) };
      if (level === STOP) moved[STOP] = { ...stop, price: beyond(left.price, to.price, -sign, decimals) };
      if (edge === RIGHT && to.time > left.time) moved[RIGHT] = { ...right, time: to.time };
      if (edge === LEFT && handle !== LEFT && to.time < right.time) {
        for (const i of [LEFT, TARGET, STOP]) moved[i] = { ...moved[i], time: to.time };
      }
      if (handle === LEFT) {
        const time = to.time < right.time ? to.time : left.time;
        const price = beyond(stop.price, beyond(target.price, to.price, -sign, decimals), sign, decimals);
        moved[LEFT] = time === to.time && price === to.price ? to : { time, price };
        moved[TARGET] = { ...target, time };
        moved[STOP] = { ...stop, time };
        moved[RIGHT] = { ...right, price };
      }
      return moved;
    },
    rows: [{ name: "Entry", price: true, time: true }, { name: "Target", price: true }, { name: "Stop loss", price: true }, { name: "Right edge", time: true }],
    refuse: ([left, target, stop, right]) => {
      if ((target.price - left.price) * sign <= 0 || (stop.price - left.price) * sign >= 0)
        return long ? "The target must be above the entry and the stop loss below it." : "The target must be below the entry and the stop loss above it.";
      return right.time <= left.time ? "The right edge must be later than the entry." : undefined;
    },
  };
}

export const longPosition = position(true);
export const shortPosition = position(false);
