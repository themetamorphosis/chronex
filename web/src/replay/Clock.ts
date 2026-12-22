import type { Fill, OrderReply } from "../api";

/** Updates per second. */
export const SPEEDS = [10, 7, 5, 3, 1, 0.5, 0.3, 0.2, 0.1];

/** The time of an open replay session, and the trades at that time. Everything in here comes from the server. */
export class Clock {
  /** Everything that filled so far, oldest first. */
  fills: Fill[];
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    readonly id: number,
    /** The end of the last minute that may be seen. */
    public now: number,
    public trades: OrderReply,
    private readonly onChange: () => void,
  ) {
    this.fills = trades.filled;
  }

  set(now: number, trades: OrderReply) {
    this.now = now;
    this.trades = trades;
    // After going back, what filled later never happened.
    if (trades.filled.length || this.fills.some((f) => f.time > now)) this.fills = [...this.fills.filter((f) => f.time <= now), ...trades.filled];
    this.onChange();
  }

  /** One thing at a time: while candles load the clock can't move, so none is missed in between. */
  turn<T>(job: () => Promise<T>): Promise<T> {
    const mine = this.last.then(job);
    this.last = mine.catch(() => {});
    return mine;
  }
}
