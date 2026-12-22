import { isStart } from "../sessions";
import { length } from "../intervals";

export type Value = number | string | boolean;
export type Settings = Record<string, Value>;

/** One row in the settings window. Colors are written with their opacity, as #rrggbbaa. */
export type Field = { key: string; title: string } & (
  | { type: "check"; standard: boolean }
  | { type: "number"; standard: number; min: number; max: number; step: number }
  | { type: "color"; standard: string }
  | { type: "dash"; standard: Dash }
  | { type: "time"; standard: string }
  /** From a time to another one, which has a key of its own. */
  | { type: "hours"; standard: string; end: string; standardEnd: string }
);
export interface Group {
  title?: string;
  fields: Field[];
}

export const DASHES = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
export type Dash = keyof typeof DASHES;

/** The candles an indicator can be shown on: each kind has its own shortest and longest. */
export const UNITS = { minutes: ["Minutes", 59], hours: ["Hours", 24], days: ["Days", 1], weeks: ["Weeks", 1], months: ["Months", 12] } as const;
export type Unit = keyof typeof UNITS;
export type Visibility = Partial<Record<Unit, { on: boolean; from: number; to: number }>>;

/** One of the values that the server gives for each candle, and the settings it's drawn with. */
export interface Plot {
  /** The setting that switches it on and off. */
  show?: string;
  color: string;
  /** Below zero. */
  below?: string;
  width?: string;
  /** Steps don't connect one level with the next. */
  draw?: "steps" | "columns";
}

export interface Kind {
  title: string;
  /** What the legend calls it. */
  name: (settings: Settings) => string;
  /** Has a pane of its own under the chart, because its values aren't prices. */
  pane?: { digits?: number; levels?: number[] };
  inputs: Group[];
  style: Group[];
  /** Where it means anything. */
  units: Unit[];
  /** The questions for the server. */
  asks: (settings: Settings) => object[];
  plots: Plot[];
}

const number = (key: string, title: string, standard: number, max = 500, min = 1, step = 1): Field => ({ type: "number", key, title, standard, min, max, step });
const color = (key: string, title: string, standard: string): Field => ({ type: "color", key, title, standard });
const check = (key: string, title: string): Field => ({ type: "check", key, title, standard: true });
const width = (key: string, title: string, standard = 1) => number(key, title, standard, 4);

const ALL: Unit[] = ["minutes", "hours", "days", "weeks", "months"];
const INTRADAY: Unit[] = ["minutes", "hours"];
const BLUE = "#2962ffff";

/** With one length and one line. */
function simple(kind: string, short: string, title: string, standard: number, ink: string, pane?: Kind["pane"]): Kind {
  return {
    title,
    name: (s) => `${short} ${s.length}`,
    pane,
    inputs: [{ fields: [number("length", "Length", standard)] }],
    style: [{ fields: [color("color", "Line Color", ink), width("width", "Line Width")] }],
    units: ALL,
    asks: (s) => [{ kind, length: s.length }],
    plots: [{ color: "color", width: "width" }],
  };
}

/** The user's own indicator, as its settings window and the chart show it. Lines are where that chart has them. */
const timings: Kind = {
  title: "FX SPEEDRUNNER - TIMINGS",
  name: () => "FX SPEEDRUNNER - TIMINGS",
  inputs: [
    {
      title: "Asian range (Tokyo time)",
      fields: [
        check("asiaOutline", "Show Outline"),
        check("asiaBackground", "Show Background"),
        { type: "hours", key: "asiaStart", title: "Session Time", standard: "08:00", end: "asiaEnd", standardEnd: "14:00" },
        color("asiaOutlineColor", "Outline Color", "#787b8680"),
        color("asiaBackgroundColor", "Background Color", "#787b8608"),
        width("asiaWidth", "Outline Width"),
      ],
    },
    {
      title: "Frankfurt and London open (London time)",
      fields: [
        check("londonLines", "Show Lines"),
        { type: "time", key: "frankfurtOpen", title: "Frankfurt Open", standard: "07:00" },
        { type: "time", key: "londonOpen", title: "London Open", standard: "08:00" },
        color("londonColor", "Line Color", "#363a4526"),
        width("londonWidth", "Line Width"),
        { type: "dash", key: "londonDash", title: "Line Style", standard: "solid" },
      ],
    },
    {
      title: "New York killzone and open (New York time)",
      fields: [
        check("newYorkLines", "Show Lines"),
        { type: "time", key: "newYorkKillzone", title: "New York Killzone", standard: "07:00" },
        { type: "time", key: "newYorkOpen", title: "New York Open", standard: "08:00" },
        color("newYorkColor", "Line Color", "#363a4526"),
        width("newYorkWidth", "Line Width"),
        { type: "dash", key: "newYorkDash", title: "Line Style", standard: "solid" },
      ],
    },
    {
      title: "New York reversal (New York time)",
      fields: [
        check("reversalBox", "Show Box"),
        { type: "hours", key: "reversalStart", title: "Session Time", standard: "08:30", end: "reversalEnd", standardEnd: "09:45" },
        color("reversalColor", "Box Color", "#227c7c14"),
      ],
    },
    {
      title: "London close (London time)",
      fields: [
        check("closeBox", "Show Box"),
        { type: "hours", key: "closeStart", title: "Session Time", standard: "15:00", end: "closeEnd", standardEnd: "17:00" },
        color("closeColor", "Box Color", "#2962ff14"),
      ],
    },
  ],
  style: [{ title: "Graphic objects", fields: [check("boxes", "Boxes"), check("lines", "Lines")] }],
  units: INTRADAY,
  asks: (s) => [
    { kind: "hours", zone: "Asia/Tokyo", start: s.asiaStart, end: s.asiaEnd },
    { kind: "hours", zone: "America/New_York", start: s.reversalStart, end: s.reversalEnd },
    { kind: "hours", zone: "Europe/London", start: s.closeStart, end: s.closeEnd },
    { kind: "moment", zone: "Europe/London", at: s.frankfurtOpen },
    { kind: "moment", zone: "Europe/London", at: s.londonOpen },
    { kind: "moment", zone: "America/New_York", at: s.newYorkKillzone },
    { kind: "moment", zone: "America/New_York", at: s.newYorkOpen },
  ],
  plots: [],
};

/** Boxes and lines of the timings, in the order of their questions. Undefined is switched off. */
export function shapesOf(s: Settings) {
  const box = (fill?: Value, outline?: Value, width?: Value) => (s.boxes && (fill || outline) ? { fill: fill as string, outline: outline as string, width: width as number } : undefined);
  const line = (city: string) => (s.lines && s[`${city}Lines`] ? { color: s[`${city}Color`] as string, width: s[`${city}Width`] as number, dash: s[`${city}Dash`] as Dash } : undefined);
  return {
    boxes: [
      box(s.asiaBackground && s.asiaBackgroundColor, s.asiaOutline && s.asiaOutlineColor, s.asiaWidth),
      box(s.reversalBox && s.reversalColor),
      box(s.closeBox && s.closeColor),
    ],
    lines: [line("london"), line("london"), line("newYork"), line("newYork")],
  };
}

export const KINDS: Record<string, Kind> = {
  timings,
  ema: simple("ema", "EMA", "Moving Average Exponential", 9, BLUE),
  sma: simple("sma", "SMA", "Moving Average Simple", 9, BLUE),
  bollinger: {
    title: "Bollinger Bands",
    name: (s) => `BB ${s.length} ${s.width}`,
    inputs: [{ fields: [number("length", "Length", 20), number("width", "StdDev", 2, 50, 0.1, 0.1)] }],
    style: [
      {
        fields: [
          color("middleColor", "Basis Color", BLUE),
          color("upperColor", "Upper Color", "#f23645ff"),
          color("lowerColor", "Lower Color", "#089981ff"),
          width("lineWidth", "Line Width"),
        ],
      },
    ],
    units: ALL,
    asks: (s) => [{ kind: "bollinger", length: s.length, width: s.width }],
    plots: ["middleColor", "upperColor", "lowerColor"].map((color) => ({ color, width: "lineWidth" })),
  },
  vwap: {
    title: "Volume Weighted Average Price",
    name: () => "VWAP",
    inputs: [],
    style: [{ fields: [color("color", "Line Color", BLUE), width("width", "Line Width")] }],
    units: INTRADAY,
    asks: () => [{ kind: "vwap" }],
    plots: [{ color: "color", width: "width" }],
  },
  previous: {
    title: "Previous Day and Week High and Low",
    name: () => "PDH PDL PWH PWL",
    inputs: [],
    style: [
      { title: "Previous day", fields: [check("day", "Show Lines"), color("dayColor", "Line Color", "#ff6d00ff"), width("dayWidth", "Line Width")] },
      { title: "Previous week", fields: [check("week", "Show Lines"), color("weekColor", "Line Color", "#7e57c2ff"), width("weekWidth", "Line Width")] },
    ],
    units: [...INTRADAY, "days"],
    asks: () => [{ kind: "previous" }],
    plots: ["day", "day", "week", "week"].map((period) => ({ show: period, color: `${period}Color`, width: `${period}Width`, draw: "steps" })),
  },
  rsi: simple("rsi", "RSI", "Relative Strength Index", 14, "#7e57c2ff", { digits: 2, levels: [70, 50, 30] }),
  macd: {
    title: "Moving Average Convergence Divergence",
    name: (s) => `MACD ${s.fast} ${s.slow} ${s.signal}`,
    pane: {},
    inputs: [{ fields: [number("fast", "Fast Length", 12), number("slow", "Slow Length", 26), number("signal", "Signal Smoothing", 9)] }],
    style: [
      {
        fields: [
          color("aboveColor", "Histogram Above 0", "#26a69aff"),
          color("belowColor", "Histogram Below 0", "#ef5350ff"),
          color("macdColor", "MACD Color", BLUE),
          color("signalColor", "Signal Color", "#ff6d00ff"),
          width("width", "Line Width"),
        ],
      },
    ],
    units: ALL,
    asks: (s) => [{ kind: "macd", fast: s.fast, slow: s.slow, signal: s.signal }],
    plots: [
      { color: "aboveColor", below: "belowColor", draw: "columns" },
      { color: "macdColor", width: "width" },
      { color: "signalColor", width: "width" },
    ],
  },
  atr: simple("atr", "ATR", "Average True Range", 14, "#b71c1cff", {}),
};

export interface Indicator {
  id: number;
  kind: string;
  settings: Settings;
  visible: Visibility;
  hidden: boolean;
  /** How high its own pane is, as a part of the chart's height. */
  height?: number;
}

const fieldsOf = (kind: Kind) => [...kind.inputs, ...kind.style].flatMap((group) => group.fields);

export function standardOf(name: string): Pick<Indicator, "settings" | "visible"> {
  const kind = KINDS[name];
  const settings: Settings = {};
  for (const field of fieldsOf(kind)) {
    settings[field.key] = field.standard;
    if (field.type === "hours") settings[field.end] = field.standardEnd;
  }
  return { settings, visible: Object.fromEntries(kind.units.map((unit) => [unit, { on: true, from: 1, to: UNITS[unit][1] }])) };
}

export function isGood(field: Field, value: unknown): value is Value {
  switch (field.type) {
    case "check":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && value >= field.min && value <= field.max && (field.step < 1 || Number.isInteger(value));
    case "color":
      return typeof value === "string" && /^#[0-9a-f]{8}$/.test(value);
    case "dash":
      return typeof value === "string" && Object.hasOwn(DASHES, value);
    case "time":
    case "hours":
      return isStart(value);
  }
}

/** What was remembered. Whatever is damaged gets its standard value, and an unknown indicator is left out. */
export function indicatorsOf(saved: unknown): Indicator[] {
  if (!Array.isArray(saved)) return [];
  const list = saved.filter((it) => it && typeof it.kind === "string" && Object.hasOwn(KINDS, it.kind));
  return list.map(({ kind, settings: own, visible: shown, hidden, height }, i) => {
    const { settings, visible } = standardOf(kind);
    for (const field of fieldsOf(KINDS[kind])) {
      const keys = field.type === "hours" ? [field.key, field.end] : [field.key];
      for (const key of keys) if (isGood(field, own?.[key])) settings[key] = own[key];
    }
    for (const unit of KINDS[kind].units) {
      const it = shown?.[unit];
      const good = it && typeof it.on === "boolean" && [it.from, it.to].every((n) => Number.isInteger(n) && n >= 1 && n <= UNITS[unit][1]);
      if (good) visible[unit] = { on: it.on, from: it.from, to: it.to };
    }
    return { id: i + 1, kind, settings, visible, hidden: hidden === true, height: height > 0.02 && height < 20 ? height : undefined };
  });
}

/** Whether it's shown on candles of this interval. */
export function isShown({ hidden, visible }: Indicator, tf: string) {
  const minutes = length(tf);
  const [unit, count]: [Unit, number] = tf.endsWith("M")
    ? ["months", parseInt(tf)]
    : tf === "W"
      ? ["weeks", 1]
      : tf === "D"
        ? ["days", 1]
        : minutes < 60
          ? ["minutes", minutes]
          : ["hours", minutes / 60];
  const range = visible[unit];
  return !hidden && range !== undefined && range.on && count >= range.from && count <= range.to;
}
