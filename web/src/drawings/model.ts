/** Real unix seconds, UTC, and a price. Never pixels or candle numbers, so it means the same on every timeframe. */
export interface Point {
  readonly time: number;
  readonly price: number;
}

export const DASHES = ["solid", "dashed", "dotted"] as const;
export type Dash = (typeof DASHES)[number];
export const WIDTHS = [1, 2, 3, 4];

export interface Style {
  /** #rrggbb, or `auto`: the standard color of drawn lines, light on a dark background. */
  color: string;
  width: number;
  dash: Dash;
}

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

/** All there is to a tool. The base does the rest: placing, moving, selecting, undoing and saving. */
export interface Tool {
  name: string;
  title: string;
  /** Named as in `useKeys`. */
  key: string;
  /** Drawn in 28 x 28. */
  icon: string;
  /** How many points are placed. */
  points: number;
  /** Shows the price of its first point on the axis. */
  label?: boolean;
  /** What is drawn, and where a click selects it. */
  lines: (points: Pixel[], area: { width: number; height: number }) => [from: Pixel, to: Pixel][];
}

/** SPEC.md 1.1. */
export const STANDARD: Style = { color: "auto", width: 1, dash: "solid" };

const brightness = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
};
export const inkOf = ({ color }: Style, background: string) => (color !== "auto" ? color : brightness(background) < 128 ? "#b8b8b8" : "#464646");
/** Readable on this color. */
export const textOn = (color: string) => (brightness(color) < 150 ? "#ffffff" : "#000000");

const isColor = (color: unknown) => color === "auto" || (typeof color === "string" && /^#[0-9a-f]{6}$/.test(color));
export const isStyle = (style: Partial<Style> | undefined): style is Style =>
  isColor(style?.color) && WIDTHS.includes(style!.width!) && DASHES.includes(style!.dash!);
