import { useCallback, useEffect, useRef, useState } from "react";
import { getResults, Refusal, type Fill, type Results } from "../api";
import type { Trading } from "../replay/useReplay";
import type { Starts } from "../sessions";

interface Loaded {
  results: Results;
  /** The replay time they are of, and everything that had filled by then. */
  now: number;
  fills: Fill[];
}

/**
 * Statistics and trades of a session, asked again whenever something filled or was undone. With `equity` also after
 * every step while a trade is open, because its profit counts there. The ones from before stay until the new ones are
 * here, but never if they know something that hasn't happened yet or never will.
 */
export function useResults(session: number, trading: Trading, zone: string, starts: Starts, equity: boolean) {
  const { fills, now } = trading;
  const moment = equity && trading.account.positions.length ? now : undefined;
  const [loaded, setLoaded] = useState<Loaded>();
  const [problem, setProblem] = useState<string>();
  /** Of something else that was asked, so it stays when new results come. */
  const [failed, setFailed] = useState<string>();
  const [count, setCount] = useState(0);
  const refresh = useCallback(() => setCount((n) => n + 1), []);
  const latest = useRef(trading);
  useEffect(() => void (latest.current = trading));
  useEffect(() => {
    const request = new AbortController();
    const { inTurn, check } = latest.current;
    inTurn(async ({ revision, now, fills }) => {
      request.signal.throwIfAborted();
      return { results: await getResults(session, revision, zone, starts, request.signal), now, fills };
    })
      .then((loaded) => {
        if (request.signal.aborted) return;
        setLoaded(loaded);
        setProblem(undefined);
      })
      .catch(async (e: Error) => {
        if (request.signal.aborted) return;
        if (!(e instanceof Refusal && e.status === 412)) throw e;
        // It moved on meanwhile, here or in another tab.
        await check();
        refresh();
      })
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
  }, [session, fills, moment, zone, starts, count, refresh]);

  const fits = loaded && loaded.now <= now && loaded.fills.every((fill, i) => fill === fills[i]);
  // For good: going forward again can turn out differently.
  if (loaded && !fits) {
    setLoaded(undefined);
    refresh();
  }
  return { results: fits ? loaded.results : undefined, problem: failed ?? problem, setFailed, refresh };
}
