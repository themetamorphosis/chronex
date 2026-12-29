import { useCallback, useEffect, useReducer, useRef, useState, type RefObject } from "react";
import { createSession, getSessions, getTrades, previewOrder, Refusal, sendOrder, type Fill, type Move, type OrderAsk, type Preview, type Session, type SymbolInfo } from "../api";
import type { ChartHandle } from "../chart/Chart";
import type { Start, View } from "../chart/History";
import { START } from "../chart/look";
import { crosshairTime, ticker } from "../format";
import { length } from "../intervals";
import { recall, remember } from "../memory";
import type { SessionId, Starts } from "../sessions";
import { shifted } from "../zones";
import { Clock } from "./Clock";

const DAY = 86400;
/** Beside the newest candle, when the start wasn't chosen on the chart itself. */
const ROOM = START.offset * START.spacing;

/**
 * Off, then `choosing` where to start with the bar already there, then a session, which is `view.clock`. During a
 * session a new start moves the same session.
 */
export function useReplay(
  view: View | undefined,
  setView: (change: (old?: View) => View | undefined) => void,
  chart: RefObject<ChartHandle | null>,
  zone: string,
  starts: Starts,
  symbols: SymbolInfo[],
) {
  /** The clock keeps the time and the trades. This only shows them again. */
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [choosing, setChoosing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  /** The open question: where to start, or where to jump to. */
  const [asking, setAsking] = useState<"start" | "date" | "price">();
  /** Going back that would undo trades, waiting for a yes. */
  const [undoing, setUndoing] = useState<{ text: string; how: Move; room?: number; revision: string }>();
  const [offer, setOffer] = useState<Session>();
  const [playing, setPlaying] = useState<boolean | "held">(false);
  const [speed, setSpeed] = useState(() => recall().speed ?? 1);
  const [ownStep, setOwnStep] = useState(() => recall().step);

  const clock = view?.clock;
  const step = view && ownStep && length(ownStep) < length(view.tf) ? ownStep : undefined;

  /** Counts what the user chose, so an answer that comes after another choice can be told from the newest one. */
  const choice = useRef(0);
  useEffect(() => void choice.current++, [view?.symbol.symbol]);

  /** The clock of a saved session, for the view that will show it. */
  const resume = async (session: Session, signal?: AbortSignal) =>
    new Clock(session.id, await getTrades(session.id, signal), changed, async () => chart.current?.refresh());
  /** Shows the session on a chart of its own symbol, unless the user chose something else while it was loading. */
  const enter = async (find: () => Session | Promise<Session>, room: number) => {
    const mine = ++choice.current;
    let session: Session, clock: Clock;
    try {
      session = await find();
      clock = await resume(session);
    } catch (e) {
      if (mine !== choice.current) return;
      throw e;
    }
    if (mine !== choice.current) return;
    remember({ replay: session.id });
    setChoosing(false);
    setOffer(undefined);
    const symbol = symbols.find((s) => s.symbol === session.symbol);
    remember({ symbol: session.symbol });
    setView((old) => old && { ...old, symbol: symbol ?? old.symbol, clock, goto: { newest: room } });
  };
  const choose = () => {
    setOffer(undefined);
    setChoosing(true);
    setSelecting(true);
  };
  const close = () => {
    choice.current++;
    setPlaying(false);
    setSelecting(false);
    setChoosing(false);
    setAsking(undefined);
    setUndoing(undefined);
    if (!clock) return;
    remember({ replay: undefined });
    setView((old) => old && { ...old, clock: undefined, goto: undefined });
  };
  /** From the list, also while another one is open. */
  const openSaved = async (session: Session) => {
    setPlaying(false);
    setSelecting(false);
    setAsking(undefined);
    setUndoing(undefined);
    await enter(() => session, ROOM);
  };
  /** The Replay button. */
  const toggle = async () => {
    if (clock || choosing) return close();
    if (offer) return setOffer(undefined);
    const mine = ++choice.current;
    try {
      const saved = (await getSessions()).find((s) => s.symbol === view?.symbol.symbol);
      if (mine !== choice.current) return;
      if (saved) setOffer(saved);
      else choose();
    } catch (e) {
      chart.current?.tell((e as Error).message);
    }
  };

  const begin = async ({ time, room }: Start) => {
    setPlaying(false);
    setSelecting(false);
    setAsking(undefined);
    if (!view) return;
    if (clock) return void send({ to: time }, room);
    try {
      const { symbol } = view.symbol;
      await enter(() => createSession(`${ticker(symbol)} ${crosshairTime(shifted(time, zone))}`, symbol, time), room);
    } catch (e) {
      chart.current?.tell((e as Error).message);
      setChoosing(true);
      setSelecting(true);
    }
  };
  // The chart listens for as long as something is being selected, so this must stay the same function.
  const latest = useRef(begin);
  useEffect(() => void (latest.current = begin));
  const onStart = useCallback((start: Start) => void latest.current(start), []);

  const first = () => view && begin({ time: view.symbol.first + DAY, room: ROOM });
  /** Any moment with some history before it and some time to trade after it. */
  const random = () => {
    if (!view) return;
    const [from, to] = [view.symbol.first + 90 * DAY, view.symbol.last - 30 * DAY];
    void begin({ time: Math.max(from + Math.floor(Math.random() * (to - from)), view.symbol.first + DAY), room: ROOM });
  };
  const toEnd = () => view && begin({ time: view.symbol.last + 60, room: ROOM });

  /** Tells whether the clock moved. Going back over trades asks first, and `undo` is the revision that was asked about. */
  const send = async (how: Move, room?: number, undo?: string): Promise<boolean> => {
    if (!clock || !chart.current) return false;
    try {
      const moved = await chart.current.move(clock, how, room, undo);
      if (moved) setUndoing(undefined);
      return moved;
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      // The yes was about other trades than there are now, so ask again.
      if (e.status === 412) return send(how, room);
      setUndoing({ text: e.message, how, room, revision: clock.trades.revision });
      return false;
    }
  };
  const go = (how: Move) => send(how);
  /** Forward only, and the chart goes there. */
  const jump = (how: Move) => {
    setPlaying(false);
    setSelecting(false);
    setAsking(undefined);
    void send(how, ROOM);
  };
  const ask = (what: "start" | "date" | "price") => {
    setPlaying(false);
    setSelecting(false);
    setAsking(what);
  };
  const size = step ?? view?.tf ?? "1m";
  const forward = () => go({ step: size });
  const back = () => {
    setPlaying(false);
    return go({ back: size });
  };

  // A tap steps immediately. Only temporary playback ends when the shortcut is released.
  const holdForward = () => {
    if (!clock) return;
    void forward();
    if (!playing) setPlaying("held");
  };
  useEffect(() => {
    if (!clock) return;
    const release = () => setPlaying((mode) => mode === "held" ? false : mode);
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === "Space" || event.key === "Control" || !event.ctrlKey) release();
    };
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("blur", release);
    };
  }, [clock]);

  const next = useRef(forward);
  useEffect(() => void (next.current = forward));
  useEffect(() => {
    if (!playing || !clock) return;
    const period = 1000 / speed;
    let timer: number | undefined;
    let stopped = false;
    let due = performance.now() + (playing === "held" ? Math.max(300, period) : period);
    const wait = () => (timer = window.setTimeout(tick, due - performance.now()));
    const tick = async () => {
      const moved = await next.current();
      if (stopped) return;
      // The end of the prices, or a problem that the chart tells about.
      if (!moved) return setPlaying(false);
      // Counted from when it should have been, so small delays don't add up.
      due = Math.max(due + period, performance.now());
      wait();
    };
    wait();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [playing, clock, speed]);

  /** What is on screen now. An order is about exactly this, also if it has to wait for its turn. */
  const seen = clock?.trades.revision;
  /** Gives the reason if it is refused, and the account that is the newest by then. */
  const order = async (ask: OrderAsk) => {
    if (!clock) return;
    try {
      await clock.send(async (revision) => clock.set(await sendOrder(clock.id, ask, revision)), true, seen);
    } catch (e) {
      // Looking again only helps if it stands still.
      if (clock.trades.revision !== seen) setPlaying(false);
      return { text: (e as Error).message, account: clock.trades.account };
    }
  };
  const trading = clock && {
    ...clock.trades,
    fills: clock.fills,
    order,
    /** The same, and the chart tells the reason. */
    act: async (ask: OrderAsk) => {
      const refused = (await order(ask))?.text;
      chart.current?.tell(refused);
      return refused;
    },
    /** In turn too, so it is about the time that is on screen. */
    preview: (ask: OrderAsk, signal: AbortSignal): Promise<Preview> =>
      clock
        .send(async (revision) => (signal.aborted ? {} : previewOrder(clock.id, ask, revision, signal)), false)
        .catch((e: Error) => ({ refused: e.message })),
    /** Asks something about exactly this time. The clock stands still until the answer is here. */
    inTurn: <T>(ask: (known: { revision: string; now: number; fills: Fill[] }) => Promise<T>) =>
      clock.send((revision) => ask({ revision, now: clock.now, fills: clock.fills }), false),
    pause: () => setPlaying(false),
    check: () => clock.check(),
  };

  return {
    now: clock?.now,
    trading,
    undoing: undoing?.text,
    undo: () => {
      setUndoing(undefined);
      if (undoing) void send(undoing.how, undoing.room, undoing.revision);
    },
    keepTrades: () => setUndoing(undefined),
    open: choosing || clock !== undefined,
    selecting,
    asking,
    offer,
    playing: !!playing,
    holdForward,
    speed,
    step,
    resume,
    openSaved,
    toggle,
    close,
    onStart,
    choose,
    continueOffer: () => {
      if (!offer) return;
      setOffer(undefined);
      void enter(() => offer, ROOM).catch((e: Error) => chart.current?.tell(e.message));
    },
    closeOffer: () => setOffer(undefined),
    select: () => {
      setPlaying(false);
      setSelecting(true);
    },
    /** Escape. Without a session there is nothing left to show. */
    stopSelecting: () => (clock ? setSelecting(false) : close()),
    ask: () => ask("start"),
    stopAsking: () => {
      setAsking(undefined);
      if (!clock) setSelecting(true);
    },
    askDate: () => ask("date"),
    askPrice: () => ask("price"),
    nextSession: (session: SessionId) => jump({ session, at: starts[session] }),
    /** To the end of this day or week, or of the next one when standing at an end. */
    next: (step: "D" | "W") => jump({ step, jump: true }),
    jumpTo: (time: number) => {
      if (!clock) return;
      if (time > clock.now) return jump({ to: time });
      setAsking(undefined);
      chart.current?.tell("Jumps only go forward. Choose a later time.");
    },
    jumpToPrice: (price: number, limit: number) => jump({ price, limit }),
    beginAt: (time: number) => void begin({ time, room: ROOM }),
    first,
    random,
    toEnd,
    togglePlay: () => clock && (setSelecting(false), setPlaying(!playing)),
    forward: () => void forward(),
    back: () => void back(),
    pickSpeed: (speed: number) => {
      remember({ speed });
      setSpeed(speed);
    },
    pickStep: (step?: string) => {
      remember({ step });
      setOwnStep(step);
    },
  };
}

export type Replay = ReturnType<typeof useReplay>;
export type Trading = NonNullable<Replay["trading"]>;
