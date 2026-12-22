/** Updates per second. */
export const SPEEDS = [10, 7, 5, 3, 1, 0.5, 0.3, 0.2, 0.1];

/** The time of an open replay session. */
export class Clock {
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    readonly id: number,
    /** The end of the last minute that may be seen. */
    public now: number,
    private readonly onMove: (now: number) => void,
  ) {}

  set(now: number) {
    this.now = now;
    this.onMove(now);
  }

  /** One thing at a time: while candles load the clock can't move, so none is missed in between. */
  turn<T>(job: () => Promise<T>): Promise<T> {
    const mine = this.last.then(job);
    this.last = mine.catch(() => {});
    return mine;
  }
}
