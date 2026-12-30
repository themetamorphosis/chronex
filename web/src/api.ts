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

/** An answer that isn't ok. `status` 409 means it needs a yes first, 412 that the session isn't as the browser has it. */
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
const send = <T>(method: string, path: string, body: object, signal?: AbortSignal) =>
  ask<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
const post = <T>(path: string, body: object, signal?: AbortSignal) => send<T>("POST", path, body, signal);

export const getSymbols = (signal: AbortSignal) => get<SymbolInfo[]>("/api/symbols", signal);

/** The download of prices that the server does by itself. */
export interface Fetching {
  running: boolean;
  /** Whether it is, or the last one was, the ready-made files. */
  ready: boolean;
  stage: "looking" | "fetching" | "saving" | null;
  /** From 0 to 1. */
  share: number | null;
  /** Seconds, once they are known. */
  left: number | null;
  /** The source wants to be left alone for a while. */
  waiting: boolean;
  stopping: boolean;
  /** How the last one ended. */
  result: "done" | "stopped" | "failed" | null;
  problem: string | null;
  /** Goes up every time there are new prices. */
  updates: number;
}
export const getFetch = () => get<Fetching>("/api/history");
/** `from` is a day like 2021-12-23. */
export const startFetch = (from: string, symbols: string[]) => post<Fetching>("/api/history", { from, symbols });
/** Gets the ready-made files from that day on. */
export const startReady = (from: string, refresh = false) => post<Fetching>("/api/history", { ready: true, from, refresh });
export const stopFetch = () => send<Fetching>("DELETE", "/api/history", {});

/** The folder that uninstalling deletes, or null where the app can't be uninstalled. */
export const getOwnFolder = () => get<{ folder: string | null }>("/api/uninstall");
/** The server ends afterwards. `left` is what it couldn't delete, and why. */
export const uninstall = () => post<{ left: string[] }>("/api/uninstall", { everything: true });

export const checkUpdate = () => get<{ version: string | null }>("/api/update");
export const installUpdate = (version: string) => post<{ restarting: true }>("/api/update", { version });
export const runningVersion = () => ask<{ version: string }>("/api/version", { cache: "no-store", signal: AbortSignal.timeout(3000) });

/** Year 2100, as in the server. */
const FAR_FUTURE = 4_102_444_800;

export interface CandlePage {
  /** Oldest first. */
  candles: Candle[];
  more_before: boolean;
  more_after: boolean;
  /** Only of a session: its time when it gave these. */
  now?: number;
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
  snapshot?: string,
): Promise<CandlePage> {
  const load = (part: object) => {
    const query = new URLSearchParams({ symbol, tf });
    if (snapshot) query.set("snapshot", snapshot);
    for (const [name, value] of Object.entries(part)) query.set(name, String(value));
    return get<CandlePage>(`${session === undefined ? "/api" : `/api/sessions/${session}`}/candles?${query}`, signal);
  };
  const { after, limit } = range;
  if (session === undefined || after === undefined) return load(range);
  // Sessions can only be asked for what comes before a time. The last candle of a day can be short, but never do more
  // than twice as many candles fit in a period as whole ones. If prices were closed for all of it, look further.
  for (let span = (limit / 2) * length(tf) * 60; ; span *= 2) {
    const page = await load({ before: after + span, limit });
    let { candles, more_before } = page;
    if (page.more_after && !candles.some(([time]) => time > after)) continue;
    // A longer period can have more than fit in one answer, and that has the last of them. The first are needed.
    while (more_before && candles[0][0] > after) {
      const earlier = await load({ before: candles[0][0], limit });
      candles = [...earlier.candles, ...candles];
      more_before = earlier.more_before;
    }
    candles = candles.filter(([time]) => time > after);
    return { candles: candles.slice(0, limit), more_before: true, more_after: page.more_after || candles.length > limit, now: page.now };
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

export const getSession = (id: number) => get<Session>(`/api/sessions/${id}`);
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
  now: number;
  /** Stands for the session exactly like this. Whoever changes it says which one they saw. */
  revision: string;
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
export const getTrades = (id: number, signal?: AbortSignal) => get<OrderReply>(`/api/sessions/${id}/account`, signal);
/** Refused with 412 if the session has another revision by now. */
export const sendOrder = (id: number, order: OrderAsk, revision: string) => post<OrderReply>(`/api/sessions/${id}/orders`, { ...order, revision });
/** The same answer without doing it, or why it would be refused. */
export type Preview = Partial<OrderReply> & { refused?: string };
export const previewOrder = (id: number, order: OrderAsk, revision: string, signal: AbortSignal) =>
  post<Preview>(`/api/sessions/${id}/orders`, { ...order, revision, preview: true }, signal);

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
 * a jump ended there. Going back over trades is refused with 409 until `undo` is true, and with 412 if the session has
 * another revision by now.
 */
export const moveSession = (id: number, move: Move & { tf?: string; undo?: boolean; revision: string }) =>
  post<OrderReply & { candles: Candle[] | null; stopped: string | null }>(`/api/sessions/${id}/move`, move);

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
export interface Reached {
  profit: number;
  r: number | null;
}
/** Everything that came from one order, as far as it is closed. */
export interface ClosedTrade {
  id: number;
  /** Stands for what the user did to open it. Never used again, unlike `id` after an undo. */
  opening: number;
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
  first_stop: number | null;
  /** The one it had at the end. */
  target: number | null;
  /** What it could have brought at its best and at its worst moment. */
  best: Reached;
  worst: Reached;
  /** In which it was opened, by its name. */
  session: string | null;
  profit: number;
  pips: number;
  r: number | null;
  unclear: boolean;
  note: string;
  tags: string[];
}
export interface Results {
  snapshot: string;
  revision: string;
  now: number;
  statistics: Statistics;
  /** Parts of 1, of the starting balance and of the highest balance. */
  return: number;
  drawdown: number | null;
  drawdown_part: number | null;
  /** The balance at the start and after everything that closed. */
  curve: [time: number, balance: number][];
  /** What the account was worth, open trades included. */
  equity: [time: number, equity: number][];
  splits: { name: string; groups: { name: string; statistics: Statistics }[] }[];
  /** In the order in which they ended. */
  trades: ClosedTrade[];
}

/** `zone` and `starts` say which weekday, hour and session a trade belongs to. Refused with 412 like an order. */
export const getResults = (id: number, revision: string, zone: string, starts: Record<string, string>, signal: AbortSignal) =>
  get<Results>(`/api/sessions/${id}/results?${new URLSearchParams({ zone, ...starts, revision })}`, signal);
export const csvAddress = (id: number, revision: string, zone: string, snapshot?: string) =>
  `/api/sessions/${id}/trades.csv?${new URLSearchParams({ zone, revision, ...(snapshot && { snapshot }) })}`;
/** The file and its name. */
export async function getFile(address: string) {
  const reply = await fetch(address).catch(() => {
    throw new Error("Can't reach the server. Is it running?");
  });
  if (!reply.ok) throw new Refusal((await reply.json().catch(() => null))?.error ?? `The server answered with error ${reply.status}.`, reply.status);
  const name = reply.headers.get("content-disposition")?.match(/filename="(.+)"/)?.[1] ?? "trades.csv";
  return { name, file: await reply.blob() };
}
/** What isn't given stays as it is. `opening` is the one of the trade that it was written about: its number can by now belong to another. */
export const saveNote = (id: number, trade: number, opening: number, part: { note: string } | { tags: string[] }) =>
  send<{ id: number; note: string; tags: string[] }>("PATCH", `/api/sessions/${id}/notes/${trade}`, { opening, ...part });

export const getDrawings = (symbol: string) => get<Drawing[]>(`/api/drawings?${new URLSearchParams({ symbol })}`);
/** Adds these, or puts them in place of the ones with the same id. */
export const saveDrawings = (symbol: string, drawings: Drawing[], base: Record<string, Drawing | null>) => send<{ saved: number }>("PUT", "/api/drawings", { symbol, drawings, base });
export const deleteDrawings = (symbol: string, ids: string[], base: Record<string, Drawing | null>) => send<{ deleted: number }>("DELETE", "/api/drawings", { symbol, ids, base });
/** For each time how many candles start at or before it, as far as the session may tell, and when the last of those and the next one start. */
export const getPlaces = async (symbol: string, tf: string, times: number[], session?: number) => {
  const query = new URLSearchParams({ symbol, tf, times: times.join(","), around: "true", ...(session !== undefined && { session: String(session) }) });
  return get<{ places: number[]; around: [number | null, number | null][] }>(`/api/drawings/places?${query}`);
};
/** How many candles are newer than the one at `time`. */
export async function countNewer(symbol: string, tf: string, time: number, signal: AbortSignal, session?: number) {
  const query = new URLSearchParams({ symbol, tf, times: `${time},${FAR_FUTURE}`, ...(session !== undefined && { session: String(session) }) });
  const [upTo, all] = (await get<{ places: number[] }>(`/api/drawings/places?${query}`, signal)).places;
  return all - upTo;
}
/** The start of the candle with `back` newer ones, or of the oldest if there are fewer, and how many newer ones it has. */
export async function candleBack(symbol: string, tf: string, back: number, signal: AbortSignal, session?: number) {
  const query = new URLSearchParams({ symbol, tf, times: "0", back: String(back), ...(session !== undefined && { session: String(session) }) });
  return (await get<{ back: [time: number, newer: number] | null }>(`/api/drawings/places?${query}`, signal)).back;
}

/** A session of one day: its real beginning, the starts of its first and last candle, and its highest and lowest price. */
export type HoursBox = [start: number, first: number, last: number, high: number, low: number];
/** See `indicators::find` in the server. For each question the values of every candle, boxes, or times. */
export const getIndicators = (symbol: string, tf: string, from: number, until: number, asks: object[], signal: AbortSignal, session?: number, averaged = false) => {
  const query = { symbol, tf, from: String(from), until: String(until), ask: JSON.stringify(asks), ...(averaged && { candles: "heikin" }), ...(session !== undefined && { session: String(session) }) };
  type Result = (number | null)[][] | HoursBox[] | number[];
  return get<{ times: number[]; results: Result[]; now: number | null }>(`/api/indicators?${new URLSearchParams(query)}`, signal);
};
