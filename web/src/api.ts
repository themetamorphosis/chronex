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

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const reply = await fetch(path, { signal }).catch((problem) => {
    if (signal.aborted) throw problem;
    throw new Error("Can't reach the server. Is it running?");
  });
  const body = await reply.json().catch(() => null);
  if (!reply.ok || body === null) throw new Error(body?.error ?? `The server answered with error ${reply.status}.`);
  return body;
}

export const getSymbols = (signal: AbortSignal) => get<SymbolInfo[]>("/api/symbols", signal);

export interface CandlePage {
  /** Oldest first. */
  candles: Candle[];
  more_before: boolean;
  more_after: boolean;
}

/** Candles that start before `before` and after the candle at `after`. Without either, the newest. */
export const getCandles = (
  symbol: string,
  tf: string,
  range: { before?: number; after?: number; limit: number },
  signal: AbortSignal,
) => {
  const query = new URLSearchParams({ symbol, tf });
  for (const [name, value] of Object.entries(range)) query.set(name, String(value));
  return get<CandlePage>(`/api/candles?${query}`, signal);
};
