import type { Candle } from "../api";

/** Real unix seconds, UTC, and a price. Never pixels or candle numbers, so it means the same on every timeframe. */
export interface Point {
  readonly time: number;
  readonly price: number;
}

export const DASHES = ["solid", "dashed", "dotted"] as const;
export type Dash = (typeof DASHES)[number];
export const WIDTHS = [1, 2, 3, 4];
/** Of a highlighter. */
const WIDE = [10, 20, 30, 40];

/** The inside of a box. */
export interface Fill {
  /** #rrggbb */
  color: string;
  /** From 0, nothing to see, to 100, nothing behind it to see. */
  opacity: number;
}

export const STATISTICS = {
  distance: "Price distance", percent: "Percentage", pips: "Pips", ticks: "Ticks",
  amount: "Account balance", pnl: "Open / closed P&L", quantity: "Quantity", ratio: "Risk/reward ratio",
};
export type Statistic = keyof typeof STATISTICS;
export type PositionLine = { color: string; width: number; dash: Dash };
export interface PositionOptions {
  compact?: boolean;
  always?: boolean;
  hidden?: Statistic[];
  priceLabels?: boolean;
  entry?: PositionLine;
  target?: PositionLine;
  stop?: PositionLine;
  lotSize?: number;
  leverage?: number;
  precision?: number;
}

export const TREND_DETAILS = {
  midpoint: "Midpoint", angle: "Angle", pips: "Pips", percent: "Percentage", bars: "Candle count",
  duration: "Elapsed time", labels: "Price labels", startArrow: "Start arrow", endArrow: "End arrow",
};
export type TrendDetail = keyof typeof TREND_DETAILS;

export interface Style {
  name?: string;
  hidden?: boolean;
  group?: { id: string; name: string };
  interval?: { tf: string; range: "only" | "above" | "below" };
  trend?: Partial<Record<TrendDetail, boolean>>;
  channelLine?: "first" | "middle" | "second";
  reverse?: boolean;
  fibLog?: boolean;
  fibAlign?: "left" | "center" | "right";
  fibVertical?: "above" | "middle" | "below";
  wrap?: number;
  textBackground?: string;
  textBorder?: string;
  /** #rrggbb, or `auto`: the standard color of drawn lines, light on a dark background. */
  color: string;
  /** 0 is no line at all, which only something with a fill can have. */
  width: number;
  dash: Dash;
  /** Of a rectangle, or of the part of a position up to its target. */
  fill?: Fill;
  /** Of the part of a position up to its stop loss. */
  stop?: Fill;
  /** Of a position: the money there is, and how much of it may be lost, in %. */
  account?: number;
  risk?: number;
  position?: PositionOptions;
  /** Of a Fibonacci. */
  levels?: Level[];
  /** Label formatting is independent of a rectangle’s border. */
  textColor?: string;
  bold?: boolean;
  italic?: boolean;
  align?: Label["align"];
  placement?: "inside" | "above" | "below";
  hiddenUnits?: string[];
  extendLeft?: boolean;
  extendRight?: boolean;
  middle?: { color: string; width: number; dash: Dash };
  text?: string;
  size?: number;
}

export interface Level {
  value: number;
  /** #rrggbb */
  color: string;
  on: boolean;
}
export const MOST_LEVELS = 24;
export const MOST_TEXT = 1000;

/** As the server keeps it. Never changed, only replaced by another one with the same id. */
export interface Drawing {
  readonly id: string;
  readonly tool: string;
  readonly points: readonly Point[];
  readonly style: Style;
  readonly locked: boolean;
  /** The highest is in front. */
  readonly order: number;
}

export interface Pixel {
  x: number;
  y: number;
}

export interface Box {
  from: Pixel;
  to: Pixel;
  fill: Fill;
}

/** A text beside a selected drawing. */
export interface Note {
  /** The middle of its edge nearest to the drawing. */
  at: Pixel;
  /** Whether it lies above that. */
  above: boolean;
  lines: string[];
  color: string;
  font?: Pick<Style, "size" | "bold" | "italic" | "textColor">;
  compact?: boolean;
}

/** Words drawn on the chart. */
export interface Label {
  /** Which part of them this is, says `align` and `valign`. */
  at: Pixel;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lines: string[];
  color: string;
  size: number;
  /** On a plate of its color. */
  plate?: boolean;
  background?: string;
  border?: string;
  wrap?: number;
  levelIndex?: number;
  bold?: boolean;
  italic?: boolean;
  lineAlign?: Label["align"];
}

/** The inside of any other shape. */
export interface Area {
  points: Pixel[];
  fill: Fill;
}

/** What a tool draws that needs more than its points on the screen. */
export interface Shapes {
  /** Each with its own color. */
  lines?: [from: Pixel, to: Pixel, color?: string, dash?: Dash, width?: number][];
  boxes?: Box[];
  areas?: Area[];
  texts?: Label[];
  pin?: { at: Pixel; color: string };
}

export interface View {
  width: number;
  /** Null where the axis has no place for the price. */
  y: (price: number) => number | null;
  text: (price: number) => string;
  /** The color of the drawing. */
  ink: string;
  /** While it is selected, being made or under the mouse. */
  open: boolean;
}

export interface Handle extends Pixel {
  square?: boolean;
  cursor?: string;
}

/** What a tool may know about the prices. */
export interface Market {
  decimals: number;
  /** Oldest first, never empty. */
  candles: Candle[];
  /** Where a time is, counted in candles. */
  placeOf: (time: number) => number;
  /** The start of the newest candle there is, which may not be loaded. */
  newest: number;
  /** Shorter candles from this moment to the end of the candle that has it in it. Undefined until they are here. */
  since?: (time: number) => Candle[] | undefined;
}

/** All there is to a tool. The base does the rest: placing, moving, selecting, undoing and saving. */
export interface Tool {
  name: string;
  title: string;
  /** Named as in `useKeys`. */
  key?: string;
  /** Drawn in 28 x 28. */
  icon: string;
  /** How many points are placed. */
  points: number;
  /** Where it doesn't look like `STANDARD`. */
  style?: Partial<Style>;
  /** Never saved: once placed it stays until the next click, or zooms the chart and is gone. */
  passing?: "stays" | "zooms";
  /** Drawn by moving with the button down. Its points also have a place inside their candle. */
  freehand?: boolean;
  /** Takes points until the last one is clicked again. `points` is how many it needs. */
  open?: boolean;
  /** Its lines follow each other, and are drawn in one stroke. */
  joined?: boolean;
  /** Where the thicknesses aren't `WIDTHS`. */
  widths?: number[];
  /** How little of what is behind it its lines hide, from 0 to 1. */
  alpha?: number;
  /** Which way a trade goes that could be made of it. */
  side?: "buy" | "sell";
  /** All points from the only one that is placed. `at` gives a point some pixels to the right of it and below it. */
  make?: (first: Point, at: (right: number, down: number) => Point, decimals: number) => Point[];
  /** Prices to show on the axis. Without a color, in the color of the line. */
  labels?: (points: readonly Point[], style: Style) => { price: number; color?: string }[];
  /** What is drawn, and where a click selects it. */
  lines?: (points: Pixel[], area: { width: number; height: number }) => [from: Pixel, to: Pixel][];
  /** Times to show on the time axis. */
  times?: (points: readonly Point[]) => number[];
  /** Drawn solid whatever the line style, and a click selects there too. */
  head?: (points: Pixel[]) => [from: Pixel, to: Pixel][];
  /** Its notes show also while it isn't selected. */
  always?: boolean;
  /** Behind the candles. A click inside selects it too. */
  boxes?: (points: Pixel[], style: Style) => Box[];
  shapes?: (points: Pixel[], drawing: Pick<Drawing, "points" | "style">, view: View) => Shapes;
  /** True opens the editor on placement. Optional labels wait for a click. */
  text?: boolean | "optional";
  notes?: (points: Pixel[], drawing: Pick<Drawing, "points" | "style">, market: Market) => Note[];
  /** Where it can be taken hold of, if that isn't at its points. */
  handles?: (points: Pixel[]) => Handle[];
  /** Axis-aligned edges that can be dragged anywhere along their length. */
  resizeEdges?: (points: Pixel[], style: Style, width: number) => [from: Pixel, to: Pixel, handle: number][];
  /** All points after a handle was dragged, if that changes more than the point with its number. */
  drag?: (points: readonly Point[], handle: number, to: Point, decimals: number) => Point[];
  /** The corner across from a handle: Shift then makes a square. */
  across?: (points: readonly Point[], handle: number) => Point | undefined;
  /** What can be typed in for each point. Without it, price and time of all. An empty list: nothing. */
  rows?: { name: string; price?: boolean; time?: boolean }[];
  /** Why these typed points can't be. */
  refuse?: (points: readonly Point[]) => string | undefined;
}

/** SPEC.md 1.1. */
export const STANDARD: Style = { color: "auto", width: 1, dash: "solid" };

const brightness = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
};
export const inkOf = ({ color }: Style, background: string) => (color !== "auto" ? color : brightness(background) < 128 ? "#b8b8b8" : "#464646");
/** Readable on this color. */
export const textOn = (color: string) => (brightness(color) < 125 ? "#ffffff" : "#000000");

const isColor = (color: unknown) => color === "auto" || (typeof color === "string" && /^#[0-9a-f]{6}$/.test(color));
const isFill = (fill: Partial<Fill> | undefined) =>
  fill === undefined || (isColor(fill?.color) && fill.color !== "auto" && fill.opacity! >= 0 && fill.opacity! <= 100);
export const isAccount = (account: unknown) => typeof account === "number" && account > 0 && account <= 1e12;
export const isRisk = (risk: unknown) => typeof risk === "number" && risk > 0 && risk <= 100;
export const isLevels = (levels: unknown) =>
  Array.isArray(levels) &&
  levels.length >= 1 &&
  levels.length <= MOST_LEVELS &&
  levels.every((it: Partial<Level>) => typeof it?.value === "number" && Math.abs(it.value) <= 100 && isColor(it.color) && it.color !== "auto" && typeof it.on === "boolean");
const isPosition = (p: PositionOptions) =>
  p !== null && typeof p === "object" && !Array.isArray(p) &&
  [p.compact, p.always, p.priceLabels].every((v) => v === undefined || typeof v === "boolean") &&
  (p.hidden === undefined || (Array.isArray(p.hidden) && p.hidden.every((v) => Object.hasOwn(STATISTICS, v)))) &&
  (p.lotSize === undefined || isAccount(p.lotSize)) &&
  (p.leverage === undefined || isAccount(p.leverage)) &&
  (p.precision === undefined || (Number.isInteger(p.precision) && p.precision >= 0 && p.precision <= 8)) &&
  [p.entry, p.target, p.stop].every((line) => line === undefined ||
    (isColor(line?.color) && line.color !== "auto" && (line.width === 0 || WIDTHS.includes(line.width)) && DASHES.includes(line.dash)));

export const isStyle = (style: Partial<Style> | undefined): style is Style =>
  isColor(style?.color) &&
  (WIDTHS.includes(style!.width!) || WIDE.includes(style!.width!) || (style!.width === 0 && style!.fill !== undefined)) &&
  DASHES.includes(style!.dash!) &&
  isFill(style!.fill) &&
  isFill(style!.stop) &&
  (style!.position === undefined || isPosition(style!.position)) &&
  (style!.account === undefined || isAccount(style!.account)) &&
  (style!.risk === undefined || isRisk(style!.risk)) &&
  (style!.levels === undefined || isLevels(style!.levels)) &&
  [style!.hidden, style!.reverse, style!.fibLog].every((v) => v === undefined || typeof v === "boolean") &&
  (style!.trend === undefined || (!!style!.trend && typeof style!.trend === "object" && Object.entries(style!.trend).every(([k, v]) => Object.hasOwn(TREND_DETAILS, k) && typeof v === "boolean"))) &&
  (style!.wrap === undefined || (Number.isInteger(style!.wrap) && style!.wrap >= 40 && style!.wrap <= 1200)) &&
  [style!.textBackground, style!.textBorder].every((c) => c === undefined || (c !== "auto" && isColor(c))) &&
  (style!.channelLine === undefined || ["first", "middle", "second"].includes(style!.channelLine)) &&
  (style!.fibAlign === undefined || ["left", "center", "right"].includes(style!.fibAlign)) &&
  (style!.fibVertical === undefined || ["above", "middle", "below"].includes(style!.fibVertical)) &&
  (style!.extendLeft === undefined || typeof style!.extendLeft === "boolean") &&
  (style!.extendRight === undefined || typeof style!.extendRight === "boolean") &&
  (style!.middle === undefined || (isColor(style!.middle?.color) && WIDTHS.includes(style!.middle.width) && DASHES.includes(style!.middle.dash))) &&
  (style!.textColor === undefined || (style!.textColor !== "auto" && isColor(style!.textColor))) &&
  (style!.bold === undefined || typeof style!.bold === "boolean") &&
  (style!.italic === undefined || typeof style!.italic === "boolean") &&
  (style!.align === undefined || ["left", "center", "right"].includes(style!.align)) &&
  (style!.placement === undefined || ["inside", "above", "below"].includes(style!.placement)) &&
  (style!.hiddenUnits === undefined || (Array.isArray(style!.hiddenUnits) && style!.hiddenUnits.every((unit) => ["m", "h", "D", "W", "M"].includes(unit)))) &&
  (style!.text === undefined || (typeof style!.text === "string" && style!.text.length <= MOST_TEXT)) &&
  (style!.size === undefined || (style!.size >= 8 && style!.size <= 72));
