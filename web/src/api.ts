import { length } from "./intervals";

export interface SymbolInfo {
  symbol: string;
  name: string;
  decimals: number;
  /** The start of the oldest and newest minute. */
  first: number;
  last: number;
}

/** Time is the real start of the candle in unix seconds, UTC. */
export type Candle = [time: number, open: number, high: number, low: number, close: number, volume: number];

async function ask<T>(path: string, how: RequestInit): Promise<T> {
  const reply = await fetch(path, how).catch((problem) => {
    if (how.signal?.aborted) throw problem;
    throw new Error("Can't reach the server. Is it running?");
  });
  const body = await reply.json().catch(() => null);
  if (!reply.ok || body === null) throw new Error(body?.error ?? `The server answered with error ${reply.status}.`);
  return body;
}

const get = <T>(path: string, signal?: AbortSignal) => ask<T>(path, { signal });
const post = <T>(path: string, body: object) =>
  ask<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const getSymbols = (signal: AbortSignal) => get<SymbolInfo[]>("/api/symbols", signal);

export interface CandlePage {
  /** Oldest first. */
  candles: Candle[];
  more_before: boolean;
  more_after: boolean;
}

/**
 * Candles that start before `before` and after the candle at `after`. Without either, the newest. With a session, only
 * what it may show.
 */
export async function getCandles(
  symbol: string,
  tf: string,
  range: { before?: number; after?: number; limit: number },
  signal: AbortSignal,
  session?: number,
): Promise<CandlePage> {
  const load = (part: object) => {
    const query = new URLSearchParams({ symbol, tf });
    for (const [name, value] of Object.entries(part)) query.set(name, String(value));
    return get<CandlePage>(`${session === undefined ? "/api" : `/api/sessions/${session}`}/candles?${query}`, signal);
  };
  const { after, limit } = range;
  if (session === undefined || after === undefined) return load(range);
  // Sessions can only be asked for what comes before a time. The last candle of a day can be short, but never do more
  // than twice as many candles fit in a period as whole ones. If prices were closed for all of it, look further.
  for (let span = (limit / 2) * length(tf) * 60; ; span *= 2) {
    const page = await load({ before: after + span, limit });
    const candles = page.candles.filter(([time]) => time > after);
    if (candles.length || !page.more_after) return { candles, more_before: true, more_after: page.more_after };
  }
}

/** A replay, as the server keeps it. */
export interface Session {
  id: number;
  symbol: string;
  /** The end of the last minute that may be seen. */
  now: number;
}

/** Newest first. */
export const getSessions = (signal?: AbortSignal) => get<Session[]>("/api/sessions", signal);
export const createSession = (name: string, symbol: string, start: number) =>
  post<Session>("/api/sessions", { name, symbol, start });

export type Move =
  /** A jump stops where a trade opens or closes. */
  | { step: string; jump?: boolean }
  | { back: string }
  | { to: number }
  /** To where the session next starts, `at` on its city's clock. */
  | { session: string; at: string }
  /** To where the price is next reached, looking no further than `limit` days. */
  | { price: number; limit: number };

/** Every candle from the first that changed on, or null when they have to be loaded again. */
export const moveSession = (id: number, move: Move & { tf?: string }) =>
  post<{ now: number; candles: Candle[] | null }>(`/api/sessions/${id}/move`, move);
