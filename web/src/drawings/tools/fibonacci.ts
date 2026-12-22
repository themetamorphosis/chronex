import type { Level, Shapes, Tool } from "../model";

/** As TradingView starts them. The hidden ones are there to be switched on. */
const level = (value: number, color: string, on = true): Level => ({ value, color, on });
export const LEVELS: Level[] = [
  level(0, "#787b86"),
  level(0.236, "#f23645"),
  level(0.382, "#ff9800"),
  level(0.5, "#4caf50"),
  level(0.618, "#089981"),
  level(0.786, "#00bcd4"),
  level(1, "#787b86"),
  level(1.272, "#ff9800", false),
  level(1.414, "#f23645", false),
  level(1.618, "#2962ff"),
  level(2.618, "#f23645"),
  level(3.618, "#9c27b0"),
  level(4.236, "#e91e63"),
];
/** The dashed line through the points that were placed. */
const TREND = "#787b86";
const SHADE = 0.15;

/**
 * The price of a level. Of a retracement it lies between the second point (0) and the first (1). Of an extension it is
 * that far, in moves from the first to the second point, from the third. In prices, so a logarithmic axis changes nothing.
 */
export const levelPrice = (prices: readonly number[], value: number) =>
  prices.length > 2 ? prices[2] + (prices[1] - prices[0]) * value : prices[1] + (prices[0] - prices[1]) * value;

const shapes: NonNullable<Tool["shapes"]> = (pixels, { points, style }, view) => {
  const prices = points.map((p) => p.price);
  const xs = pixels.map((p) => p.x);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const out: Required<Pick<Shapes, "lines" | "boxes" | "texts">> = { lines: [], boxes: [], texts: [] };
  pixels.slice(1).forEach((to, i) => out.lines.push([pixels[i], to, TREND, "dashed"]));
  let before: number | undefined;
  for (const { value, color } of style.levels!.filter((it) => it.on).sort((a, b) => a.value - b.value)) {
    const price = levelPrice(prices, value);
    const y = view.y(price);
    if (y === null) continue;
    out.lines.push([{ x: left, y }, { x: right, y }, color]);
    if (before !== undefined) out.boxes.push({ from: { x: left, y: before }, to: { x: right, y }, fill: { color, opacity: SHADE * 100 } });
    out.texts.push({ at: { x: left - 6, y }, align: "right", valign: "middle", lines: [`${value}(${view.text(price)})`], color, size: 12 });
    before = y;
  }
  return out;
};

const fibonacci = (name: string, title: string, points: number, icon: string, key?: string): Tool => ({
  name,
  title,
  key,
  icon,
  points,
  style: { levels: LEVELS },
  // All of its lines come with a color of their own.
  lines: () => [],
  shapes,
});

export const fibRetracement = fibonacci(
  "fib-retracement",
  "Fib retracement",
  2,
  "M4.5 6.5h19M4.5 11.5h19M4.5 16.5h19M9.5 22h14M9.5 22a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  "Alt+F",
);
export const fibExtension = fibonacci(
  "fib-extension",
  "Trend-based fib extension",
  3,
  "M4.5 6.5h19M4.5 11h19M5 23l6-7.5 4 4.5 8-5M6 23a1 1 0 1 1-2 0 1 1 0 0 1 2 0M12 15.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0M16 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0",
);
