import { getTrades, Refusal, type Fill, type OrderReply } from "../api";

/** Updates per second. */
export const SPEEDS = [10, 7, 5, 3, 1, 0.5, 0.3, 0.2, 0.1];

/** The time of an open replay session, and the trades at that time. Everything in here comes from the server. */
export class Clock {
  /** The end of the last minute that may be seen. */
  now: number;
  trades: OrderReply;
  /** Everything that filled so far, oldest first. */
  fills: Fill[];
  private last: Promise<unknown> = Promise.resolve();
  /** The answer to a change got lost, so the server may have it or not. Until that is known, nothing else is changed. */
  private unsure = false;

  constructor(
    readonly id: number,
    trades: OrderReply,
    private readonly onChange: () => void,
    /** Loads the candles again, after the session turned out to be different. */
    private readonly reload: () => Promise<void>,
  ) {
    this.now = trades.now;
    this.trades = trades;
    this.fills = trades.filled;
  }

  /** What the server answered to a change. */
  set(trades: OrderReply) {
    const { now } = trades;
    this.now = now;
    this.trades = trades;
    // After going back, what filled later never happened.
    if (trades.filled.length || this.fills.some((f) => f.time > now)) this.fills = [...this.fills.filter((f) => f.time <= now), ...trades.filled];
    this.onChange();
  }

  /** Gets the session as the server has it. Tells whether that is different from here. */
  async read() {
    const trades = await getTrades(this.id);
    this.unsure = false;
    if (trades.revision === this.trades.revision) return false;
    this.now = trades.now;
    this.trades = trades;
    this.fills = trades.filled;
    this.onChange();
    return true;
  }

  /** Another tab may have changed the session. Then everything on screen is brought up to date. */
  async check() {
    if (await this.turn(() => this.read())) await this.reload();
  }

  /** One thing at a time: while candles load the clock can't move, so none is missed in between. */
  turn<T>(job: () => Promise<T>): Promise<T> {
    const mine = this.last.then(job);
    this.last = mine.catch(() => {});
    return mine;
  }

  /**
   * Asks the server something about the session as it is on screen, in turn. The server refuses if it has another
   * revision. Then, and when the answer to a change got lost, everything on screen is brought up to date first, and
   * the error says so: whoever wanted something has to look again. With `seen`, the revision that somebody decided on,
   * nothing is asked if a step that was still under way has changed it before it's this one's turn.
   */
  async send<T>(ask: (revision: string) => Promise<T>, changes = true, seen?: string): Promise<T> {
    let different = false;
    try {
      return await this.turn(async () => {
        if (this.unsure && (different = await this.read())) throw new Error(LOST);
        if (seen !== undefined && seen !== this.trades.revision) throw new Error(MOVED);
        try {
          return await ask(this.trades.revision);
        } catch (e) {
          const status = e instanceof Refusal ? e.status : 0;
          // The server understood it and did nothing.
          if (status >= 400 && status < 500 && status !== 412) throw e;
          if (status !== 412 && !changes) throw e;
          this.unsure = true;
          different = await this.read();
          throw different && status !== 412 ? new Error(LOST) : e;
        }
      });
    } finally {
      if (different) await this.reload();
    }
  }
}

const MOVED = "The replay moved on before this was sent, so nothing was done. These are the prices now.";
const LOST = "An answer of the server got lost. This is how the session is now.";
