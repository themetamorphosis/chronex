import type { Account, Fill, OrderAsk } from "../api";

/** What a line stands for. Only the entry of an open position can't be moved. */
export type What = "entry" | "price" | "stop" | "target";

export interface Line {
  id: number;
  what: What;
  price: number;
  color: string;
  dashed: boolean;
}

export const BUY = "#2962ff";
export const SELL = "#f23645";
const TARGET = "#089981";

export const keyOf = ({ id, what }: Pick<Line, "id" | "what">) => `${what}-${id}`;

/** Every line of these orders and positions. The one that is being dragged is where the mouse is. */
export function linesOf({ orders, positions }: Account, dragged?: Pick<Line, "id" | "what" | "price">): Line[] {
  const lines: Line[] = [];
  const add = (id: number, what: What, price: number | null, color: string, dashed = false) => {
    const at = dragged?.id === id && dragged.what === what ? dragged.price : price;
    if (at !== null) lines.push({ id, what, price: at, color, dashed });
  };
  const all = [...positions.map((p) => ({ ...p, what: "entry" as const, price: p.entry })), ...orders.map((o) => ({ ...o, what: "price" as const }))];
  for (const { id, side, what, price, stop_loss, target } of all) {
    add(id, what, price, side === "buy" ? BUY : SELL, what === "price");
    add(id, "stop", stop_loss, SELL);
    add(id, "target", target, TARGET);
  }
  return lines;
}

/** What to ask when a line was dragged to this price. */
export const moveTo = (id: number, what: What, price: number): OrderAsk =>
  what === "price" ? { change: id, price } : { change: id, [what === "stop" ? "stop_loss" : "target"]: { price } };

/** What the x of a line does. */
export function removal(id: number, what: What): [title: string, ask: OrderAsk] {
  if (what === "entry") return [`Close position ${id}`, { close: id }];
  if (what === "price") return [`Cancel order ${id}`, { cancel: id }];
  if (what === "stop") return [`Remove stop loss ${id}`, { change: id, stop_loss: null }];
  return [`Remove target ${id}`, { change: id, target: null }];
}

export const isEntry = ({ what }: Fill) => what === "market" || what === "limit" || what === "stop";
/** Whether something was bought: opening a long or closing a short. */
export const isBought = (fill: Fill) => (fill.side === "buy") === isEntry(fill);

/** The orders that can wait at a price: one to buy and one to sell. */
export function fitting(price: number, bid: number, ask: number): { side: "buy" | "sell"; kind: "limit" | "stop" }[] {
  const buy = price < ask ? "limit" : price > ask ? "stop" : undefined;
  const sell = price > bid ? "limit" : price < bid ? "stop" : undefined;
  return [...(buy ? [{ side: "buy", kind: buy } as const] : []), ...(sell ? [{ side: "sell", kind: sell } as const] : [])];
}
