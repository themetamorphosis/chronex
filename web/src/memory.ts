import { byLength, parse } from "./intervals";

/** Which part of the history is on screen. */
export interface Place {
  /** The candle in the middle of the screen, or null when the newest candle is in view. */
  time: number | null;
  /** In candles: from the newest to the right edge, or from the candle at `time` to the exact middle. */
  offset: number;
  /** Pixels per candle. */
  spacing: number;
}

export interface Memory {
  symbol?: string;
  tf?: string;
  favorites?: string[];
  place?: Place;
}

const KEY = "tv-home";

/** What this browser remembers. Anything damaged is left out, so the app always starts. */
export function recall(): Memory {
  let saved: Memory;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
  const { symbol, tf, favorites, place } = saved;
  const isInterval = (text: unknown) => typeof text === "string" && parse(text) === text;
  const goodPlace =
    place && (place.time === null || Number.isFinite(place.time)) && Number.isFinite(place.offset) && place.spacing > 0;
  return {
    symbol: typeof symbol === "string" ? symbol : undefined,
    tf: isInterval(tf) ? tf : undefined,
    favorites: Array.isArray(favorites) ? [...new Set(favorites.filter(isInterval))].sort(byLength) : undefined,
    place: goodPlace ? place : undefined,
  };
}

export function remember(part: Memory) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...recall(), ...part }));
  } catch {
    // Storage is full or switched off: the app still works, it only forgets.
  }
}
