import { useCallback, useEffect, useRef, useState } from "react";
import { getFetch, startFetch, startReady, stopFetch, type Fetching } from "../api";

const POLL_MS = 500;

export interface PriceFetch {
  /** Unknown until the server has answered once. */
  state?: Fetching;
  problem?: string;
  start: (from: string, symbols: string[]) => void;
  startReady: (from: string, refresh?: boolean) => void;
  stop: () => void;
}

/** The download that the server does. `onNew` is called every time it has put new prices in place. */
export function useFetch(onNew: () => void): PriceFetch {
  const [state, setState] = useState<Fetching>();
  const [problem, setProblem] = useState<string>();
  const updates = useRef<number>(undefined);
  /** Answers to older questions than the last one are out of date. */
  const asked = useRef(0);
  const waiting = useRef(0);
  const newest = useRef(onNew);
  newest.current = onNew;

  const ask = useCallback(async (question: () => Promise<Fetching>) => {
    const mine = ++asked.current;
    waiting.current++;
    try {
      const state = await question();
      if (mine !== asked.current) return;
      setState(state);
      setProblem(undefined);
      if (updates.current !== undefined && updates.current !== state.updates) newest.current();
      updates.current = state.updates;
    } catch (e) {
      if (mine === asked.current) setProblem((e as Error).message);
    } finally {
      waiting.current--;
    }
  }, []);

  useEffect(() => void ask(getFetch), [ask]);
  useEffect(() => {
    if (!state?.running) return;
    // Never a second question at once: when answers take longer than this, each would make the one before it out of date.
    const timer = setInterval(() => void (waiting.current || ask(getFetch)), POLL_MS);
    return () => clearInterval(timer);
  }, [state?.running, ask]);

  return {
    state,
    problem,
    start: (from, symbols) => void ask(() => startFetch(from, symbols)),
    startReady: (from, refresh) => void ask(() => startReady(from, refresh)),
    stop: () => void ask(stopFetch),
  };
}
