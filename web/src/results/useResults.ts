import { useCallback, useEffect, useState } from "react";
import { getResults, type Fill, type Results } from "../api";
import type { Starts } from "../sessions";

/** Statistics and trades of a session, asked again whenever something filled or was undone. */
export function useResults(session: number, fills: Fill[], zone: string, starts: Starts) {
  const [results, setResults] = useState<Results>();
  const [problem, setProblem] = useState<string>();
  const [count, setCount] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    getResults(session, zone, starts, request.signal).then(
      (results) => {
        if (request.signal.aborted) return;
        setResults(results);
        setProblem(undefined);
      },
      (e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      },
    );
    return () => request.abort();
  }, [session, fills, zone, starts, count]);
  return { results, problem, setProblem, refresh: useCallback(() => setCount((n) => n + 1), []) };
}
