import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createSession, getSessions, type Move, type Session } from "../api";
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
) {
  const [now, setNow] = useState<number>();
  const [choosing, setChoosing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  /** The open question: where to start, or where to jump to. */
  const [asking, setAsking] = useState<"start" | "date" | "price">();
  const [offer, setOffer] = useState<Session>();
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => recall().speed ?? 1);
  const [ownStep, setOwnStep] = useState(() => recall().step);

  const clock = view?.clock;
  const step = view && ownStep && length(ownStep) < length(view.tf) ? ownStep : undefined;

  /** The clock of a saved session, for the view that will show it. */
  const resume = (session: Session) => {
    remember({ replay: session.id });
    setNow(session.now);
    return new Clock(session.id, session.now, setNow);
  };
  const enter = (session: Session, room: number) => {
    setChoosing(false);
    setOffer(undefined);
    const clock = resume(session);
    setView((old) => old && { ...old, clock, goto: { newest: room } });
  };
  const choose = () => {
    setOffer(undefined);
    setChoosing(true);
    setSelecting(true);
  };
  const close = () => {
    setPlaying(false);
    setSelecting(false);
    setChoosing(false);
    setAsking(undefined);
    if (!clock) return;
    remember({ replay: undefined });
    setView((old) => old && { ...old, clock: undefined, goto: undefined });
  };
  /** The Replay button. */
  const toggle = async () => {
    if (clock || choosing) return close();
    if (offer) return setOffer(undefined);
    try {
      const saved = (await getSessions()).find((s) => s.symbol === view?.symbol.symbol);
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
    if (clock) return void chart.current?.move(clock, { to: time }, room);
    try {
      const { symbol } = view.symbol;
      enter(await createSession(`${ticker(symbol)} ${crosshairTime(shifted(time, zone))}`, symbol, time), room);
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

  const go = (how: Move) => (clock && chart.current ? chart.current.move(clock, how) : Promise.resolve(false));
  /** Forward only, and the chart goes there. */
  const jump = (how: Move) => {
    setPlaying(false);
    setSelecting(false);
    setAsking(undefined);
    if (clock) void chart.current?.move(clock, how, ROOM);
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

  const next = useRef(forward);
  useEffect(() => void (next.current = forward));
  useEffect(() => {
    if (!playing || !clock) return;
    const period = 1000 / speed;
    let timer: number | undefined;
    let stopped = false;
    let due = performance.now() + period;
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

  return {
    now: clock && now,
    open: choosing || clock !== undefined,
    selecting,
    asking,
    offer,
    playing,
    speed,
    step,
    resume,
    toggle,
    close,
    onStart,
    choose,
    continueOffer: () => offer && enter(offer, ROOM),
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
