export interface SymbolInfo {
  symbol: string;
  name: string;
  decimals: number;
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

export const getCandles = (symbol: string, tf: string, signal: AbortSignal) =>
  get<{ candles: Candle[] }>(`/api/candles?symbol=${symbol}&tf=${tf}&limit=5000`, signal).then((r) => r.candles);
