import { useEffect, useState } from "react";
import type { Account, OrderAsk, Preview } from "../api";
import type { Trading } from "../replay/useReplay";

/**
 * What the server says would come of this. `answer` is only ever about exactly this question and the trades that are on
 * screen now: until that is here, there is none. `last` can also be about the same question a step of the replay ago.
 */
export function usePreview(trading: Trading, ask?: OrderAsk): { answer?: Preview; last?: Preview } {
  const [latest, setLatest] = useState<{ asked: string; account: Account; answer: Preview }>();
  const asked = ask && JSON.stringify(ask);
  // Every step of the replay and every order makes a new one.
  const { account } = trading;
  useEffect(() => {
    if (!asked) return;
    const request = new AbortController();
    void trading.preview(JSON.parse(asked), request.signal).then((answer) => request.signal.aborted || setLatest({ asked, account, answer }));
    return () => request.abort();
  }, [asked, account]);
  const last = latest?.asked === asked ? latest?.answer : undefined;
  return { answer: latest?.account === account ? last : undefined, last };
}
