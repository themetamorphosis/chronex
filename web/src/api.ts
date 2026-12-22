import type { Drawing } from "./drawings/model";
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

/** An answer that isn't ok. `status` 409 means it needs a yes first. */
export class Refusal extends Error {
  constructor(
    text: string,
    readonly status: number,
  ) {
    super(text);
  }
}

async function ask<T>(path: string, how: RequestInit): Promise<T> {
  const reply = await fetch(path, how).catch((problem) => {
    if (how.signal?.aborted) throw problem;
    throw new Error("Can't reach the server. Is it running?");
  });
  const body = await reply.json().catch(() => null);
  if (!reply.ok || body === null) throw new Refusal(body?.error ?? `The server answered with error ${reply.status}.`, reply.status);
  return body;
}

const get = <T>(path: string, signal?: AbortSignal) => ask<T>(path, { signal });
const send = <T>(method: string, path: string, body: object) =>
  ask<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = <T>(path: string, body: object) => send<T>("POST", path, body);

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
  name: string;
  /** The replay time it began with. */
  start: number;
  /** The end of the last minute that may be seen. */
  now: number;
  /** What it began with. */
  balance: number;
}

/** Newest first. */
export const getSessions = (signal?: AbortSignal) => get<Session[]>("/api/sessions", signal);
/** Without `terms`: $10,000 and no costs. Commission is per lot, slippage in pips. */
export const createSession = (name: string, symbol: string, start: number, terms?: { balance: number; commission: number; slippage: number }) =>
  post<Session>("/api/sessions", { name, symbol, start, ...terms });
export const renameSession = (id: number, name: string) => send<Session>("PATCH", `/api/sessions/${id}`, { name });
export const deleteSession = (id: number) => ask<{ deleted: number }>(`/api/sessions/${id}`, { method: "DELETE" });

export type Side = "buy" | "sell";
export type Kind = "market" | "limit" | "stop";
/** What a trade brings if it closes at its stop loss or target. */
export interface Outcome {
  profit: number;
  pips: number;
  r: number | null;
}

interface Waiting {
  id: number;
  side: Side;
  units: number;
  lots: number;
  stop_loss: number | null;
  target: number | null;
  /** The money that is 1R. */
  risk: number | null;
  at_stop: Outcome | null;
  at_target: Outcome | null;
}
export interface Order extends Waiting {
  kind: "limit" | "stop";
  price: number;
  /** In pips from the current price. */
  away: number;
}
export interface Position extends Waiting {
  entry: number;
  profit: number;
  pips: number;
  r: number | null;
}
export interface Account {
  balance: number;
  equity: number;
  orders: Order[];
  positions: Position[];
}
export interface Fill {
  /** The end of the minute in which it filled. */
  time: number;
  id: number;
  what: Kind | "closed" | "stop_loss" | "target";
  /** Of the position, also when it closes. */
  side: Side;
  price: number;
}
export interface OrderReply {
  account: Account;
  /** The last visible prices, the spread in pips. */
  quotes: { bid: number; ask: number; spread: number };
  /** What this filled, oldest first. */
  filled: Fill[];
}

type Level = { price?: number; pips?: number; r?: number };
/** See `orders::read` in the server. */
export type OrderAsk =
  | { place: Kind; side: Side; price?: number; stop_loss?: Level; target?: Level; lots?: number; units?: number; risk?: number; risk_percent?: number }
  | { change: number; price?: number; stop_loss?: Level | null; target?: Level | null }
  | { cancel: number }
  | { close: number | "all"; lots?: number }
  | { break_even: number }
  | { reverse: number };

/** The trades of a session, with everything that filled so far. */
export const getTrades = (id: number, signal?: AbortSignal) => get<OrderReply & { now: number }>(`/api/sessions/${id}/account`, signal);
export const sendOrder = (id: number, order: OrderAsk) => post<OrderReply>(`/api/sessions/${id}/orders`, order);
/** The same answer without doing it, or why it would be refused. */
export const previewOrder = (id: number, order: OrderAsk) =>
  post<Partial<OrderReply> & { refused?: string }>(`/api/sessions/${id}/orders`, { ...order, preview: true });

export type Move =
  /** A jump stops where a trade opens or closes. */
  | { step: string; jump?: boolean }
  | { back: string }
  | { to: number }
  /** To where the session next starts, `at` on its city's clock. */
  | { session: string; at: string }
  /** To where the price is next reached, looking no further than `limit` days. */
  | { price: number; limit: number };

/**
 * `candles` is every candle from the first that changed on, or null when they have to be loaded again. `stopped` is why
 * a jump ended early. Going back over trades is refused with 409 until `undo` is true.
 */
export const moveSession = (id: number, move: Move & { tf?: string; undo?: boolean }) =>
  post<OrderReply & { now: number; candles: Candle[] | null; stopped: string | null }>(`/api/sessions/${id}/move`, move);

/** What can't be worked out is null. */
export interface Statistics {
  trades: number;
  net: number;
  /** From 0 to 1. */
  win_rate: number | null;
  profit_factor: number | null;
  average_r: number | null;
  expectancy: number | null;
  largest_win: number | null;
  largest_loss: number | null;
  winning_run: number;
  losing_run: number;
  /** In seconds. */
  average_time: number | null;
}
/** Everything that came from one order, as far as it is closed. */
export interface ClosedTrade {
  id: number;
  side: Side;
  lots: number;
  /** What is not closed yet. */
  open_lots: number;
  opened: number;
  entry: number;
  closed: number;
  /** The average, if parts closed at different prices. */
  exit: number;
  why: Fill["what"];
  profit: number;
  pips: number;
  r: number | null;
  unclear: boolean;
  note: string;
  tags: string[];
}
export interface Results {
  statistics: Statistics;
  /** Parts of 1, of the starting balance and of the highest balance. */
  return: number;
  drawdown: number | null;
  drawdown_part: number | null;
  /** The balance at the start and after everything that closed. */
  curve: [time: number, balance: number][];
  splits: { name: string; groups: { name: string; statistics: Statistics }[] }[];
  /** In the order in which they ended. */
  trades: ClosedTrade[];
}

/** `zone` and `starts` say which weekday, hour and session a trade belongs to. */
export const getResults = (id: number, zone: string, starts: Record<string, string>, signal: AbortSignal) =>
  get<Results>(`/api/sessions/${id}/results?${new URLSearchParams({ zone, ...starts })}`, signal);
export const csvAddress = (id: number, zone: string) => `/api/sessions/${id}/trades.csv?${new URLSearchParams({ zone })}`;
export const saveNote = (id: number, trade: number, note: string, tags: string[]) =>
  send<{ id: number; note: string; tags: string[] }>("PUT", `/api/sessions/${id}/notes/${trade}`, { note, tags });

export const getDrawings = (symbol: string) => get<Drawing[]>(`/api/drawings?${new URLSearchParams({ symbol })}`);
/** Adds these, or puts them in place of the ones with the same id. */
export const saveDrawings = (symbol: string, drawings: Drawing[]) => send<{ saved: number }>("PUT", "/api/drawings", { symbol, drawings });
export const deleteDrawings = (symbol: string, ids: string[]) => send<{ deleted: number }>("DELETE", "/api/drawings", { symbol, ids });
/** For each time how many candles start at or before it, as far as the session may tell. */
export const getPlaces = async (symbol: string, tf: string, times: number[], session?: number) => {
  const query = new URLSearchParams({ symbol, tf, times: times.join(","), ...(session !== undefined && { session: String(session) }) });
  return (await get<{ places: number[] }>(`/api/drawings/places?${query}`)).places;
};
