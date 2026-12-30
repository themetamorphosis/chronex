import { isTheme, THEMES, type Look, type ThemeName } from "./chart/look";
import { isChartType, type ChartType } from "./chart/types";
import { optionsOf, type Options } from "./drawings/options";
import { indicatorsOf, type Indicator } from "./indicators/kinds";
import { byLength, parse } from "./intervals";
import { SPEEDS } from "./replay/Clock";
import { startsOf, type Starts } from "./sessions";
import { isZone } from "./zones";

/** Which part of the history is on screen. */
export interface Place {
  /** The candle in the middle of the screen, or null when the newest candle is in view. */
  time: number | null;
  /** In candles: from the newest to the right edge, or from the candle at `time` to the exact middle. */
  offset: number;
  /** Pixels per candle. */
  spacing: number;
}

export interface PriceRange {
  from: number;
  to: number;
}

export type AxisMode = "regular" | "percent" | "logarithmic";
export interface Axis {
  mode: AxisMode;
  invert: boolean;
}

/** What the size of an order can be given in, named as the server does. */
export const SIZE_UNITS = ["lots", "units", "risk_percent", "risk"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];

/** What the user changed in each theme. */
export type Changes = Partial<Record<ThemeName, Partial<Look>>>;

export interface Memory {
  symbol?: string;
  tf?: string;
  favorites?: string[];
  place?: Place;
  /** Only when the user chose which prices to see. */
  prices?: PriceRange;
  type?: ChartType;
  theme?: ThemeName;
  changes?: Changes;
  zone?: string;
  axis?: Axis;
  watchlist?: boolean;
  /** Whether zooming and scrolling slow down softly. Without it they do. */
  smooth?: boolean;
  /** Whether another interval keeps the date at the left edge. Without it the distance from the newest candle stays. */
  keepLeft?: boolean;
  /** The replay session that is open. */
  replay?: number;
  speed?: number;
  /** Without it, steps are as long as the chart's candles. */
  step?: string;
  /** When the sessions start, each on its city's clock. */
  starts?: Starts;
  /** Of the last order, as it was typed. */
  size?: { value: string; unit: SizeUnit };
  /** Whether positions and orders are listed under the chart. Until the user chooses, that is when there are any. */
  panel?: boolean;
  /** What the left bar has switched on. */
  drawing?: Options;
  /** On the chart, in the order of the legend. */
  indicators?: Indicator[];
}

const KEY = "chronex";
/** The app's earlier name. What was saved under it still counts until something new is saved. */
const OLD_KEY = "tv-home";

/** Only what Settings itself could have made. */
function goodChanges(saved: unknown): Changes {
  const changes: Changes = {};
  for (const [theme, look] of Object.entries(saved ?? {})) {
    if (!isTheme(theme) || !look) continue;
    const standard = THEMES[theme].look;
    const good = Object.entries(look).filter(([part, value]) => {
      if (!Object.hasOwn(standard, part)) return false;
      const isColor = typeof standard[part as keyof Look] === "string";
      return isColor ? typeof value === "string" && /^#[0-9a-f]{6}$/.test(value) : typeof value === "boolean";
    });
    changes[theme] = Object.fromEntries(good);
  }
  return changes;
}

/** What this browser remembers. Anything damaged is left out, so the app always starts. */
export function recall(): Memory {
  let saved: Memory;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
  const { symbol, tf, favorites, place, prices, type, theme, changes, zone, axis, watchlist, replay, speed, step, starts, size, panel, smooth, keepLeft } = saved;
  const isInterval = (text: unknown) => typeof text === "string" && parse(text) === text;
  const goodPlace =
    place && (place.time === null || Number.isFinite(place.time)) && Number.isFinite(place.offset) && place.spacing > 0;
  const goodPrices = prices && Number.isFinite(prices.from) && Number.isFinite(prices.to) && prices.from < prices.to;
  const goodAxis = axis && ["regular", "percent", "logarithmic"].includes(axis.mode) && typeof axis.invert === "boolean";
  return {
    symbol: typeof symbol === "string" ? symbol : undefined,
    tf: isInterval(tf) ? tf : undefined,
    favorites: Array.isArray(favorites) ? [...new Set(favorites.filter(isInterval))].sort(byLength) : undefined,
    place: goodPlace ? place : undefined,
    prices: goodPrices ? prices : undefined,
    type: isChartType(type) ? type : undefined,
    theme: isTheme(theme) ? theme : undefined,
    changes: goodChanges(changes),
    zone: isZone(zone) ? zone : undefined,
    axis: goodAxis ? axis : undefined,
    watchlist: watchlist === true,
    smooth: smooth === false ? false : undefined,
    keepLeft: keepLeft === true ? true : undefined,
    replay: Number.isInteger(replay) ? replay : undefined,
    speed: SPEEDS.includes(speed!) ? speed : undefined,
    step: isInterval(step) ? step : undefined,
    starts: startsOf(starts ?? {}),
    size: size && SIZE_UNITS.includes(size.unit) && Number(size.value) > 0 ? { value: String(size.value), unit: size.unit } : undefined,
    panel: typeof panel === "boolean" ? panel : undefined,
    drawing: optionsOf(saved.drawing),
    indicators: indicatorsOf(saved.indicators),
  };
}

let forgotten = false;
/** Removes it all, and remembers nothing from now on. */
export function forget() {
  forgotten = true;
  try {
    for (const key of [KEY, OLD_KEY]) localStorage.removeItem(key);
  } catch {
    // Storage is switched off, so there is nothing in it.
  }
}

export function remember(part: Memory) {
  if (forgotten) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...recall(), ...part }));
  } catch {
    // Storage is full or switched off: the app still works, it only forgets.
  }
}
