import type { Level, Shapes, Style, Tool } from "../model";
import { FIB_EXTENSION, FIB_RETRACEMENT } from "../../icons";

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
 * that far, in moves from the first to the second point, from the third. Interpolation uses prices unless logarithmic levels are explicitly enabled.
 */
export function levelPrice(prices: readonly number[], value: number, style: Pick<Style, "reverse" | "fibLog"> = {}) {
  const [a, b, c] = style.fibLog ? prices.map((p) => Math.log(p)) : prices;
  const price = c === undefined ? b + (a - b) * (style.reverse ? 1 - value : value) : c + (b - a) * (style.reverse ? -value : value);
  return style.fibLog ? Math.exp(price) : price;
}

const shapes: NonNullable<Tool["shapes"]> = (pixels, { points, style }, view) => {
  const prices = points.map((p) => p.price);
  const xs = pixels.map((p) => p.x);
  const left = style.extendLeft ? Math.min(0, ...xs) : Math.min(...xs);
  const right = style.extendRight ? Math.max(view.width, ...xs) : Math.max(...xs);
  const align = style.fibAlign ?? "left";
  const vertical = style.fibVertical ?? "middle";
  const outside = !style.fibAlign && !style.extendLeft && left >= 80;
  const x = outside ? left - 6 : align === "left" ? Math.max(0, left) + 6 : align === "right" ? Math.min(view.width, right) - 6 : (Math.max(0, left) + Math.min(view.width, right)) / 2;
  const valign = vertical === "above" ? "bottom" : vertical === "below" ? "top" : "middle";
  const out: Required<Pick<Shapes, "lines" | "boxes" | "texts">> = { lines: [], boxes: [], texts: [] };
  pixels.slice(1).forEach((to, i) => out.lines.push([pixels[i], to, TREND, "dashed"]));
  let before: number | undefined;
  for (const [levelIndex, { value, color }] of [...style.levels!.entries()].filter(([, it]) => it.on).sort((a, b) => a[1].value - b[1].value)) {
    const price = levelPrice(prices, value, style);
    if (!Number.isFinite(price)) continue;
    const y = view.y(price);
    if (y === null) continue;
    out.lines.push([{ x: left, y }, { x: right, y }, color]);
    if (before !== undefined) out.boxes.push({ from: { x: left, y: before }, to: { x: right, y }, fill: { color, opacity: SHADE * 100 } });
    out.texts.push({ levelIndex, at: { x, y: y + (vertical === "above" ? -3 : vertical === "below" ? 3 : 0) }, align: outside ? "right" : align, valign, lines: [`${value}(${view.text(price)})`], color, size: 12 });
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
  FIB_RETRACEMENT,
  "Alt+F",
);
export const fibExtension = fibonacci(
  "fib-extension",
  "Trend-based fib extension",
  3,
  FIB_EXTENSION,
);
