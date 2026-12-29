import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { getCandles, getResults, getTrades, getFile, csvAddress, Refusal, type ClosedTrade, type Results, type Session } from "../api";
import type { Look, ThemeName } from "../chart/look";
import * as format from "../format";
import { frame, type Around, type ReportData } from "./model";
import { Report } from "./Report";
import { everyCandle, pageOf } from "./save";

interface Props {
  session: Session;
  starts: Record<string, string>;
  results: Results;
  decimals: number;
  zone: string;
  theme: ThemeName;
  look: Look;
  onClose: () => void;
}

/** The report of the open session, over the chart. */
export function SessionReport({ session, starts, results, decimals, zone, theme, look, onClose }: Props) {
  const { id, name, symbol, balance } = session;
  const data = useMemo<ReportData>(
    () => ({ name, symbol: format.ticker(symbol), decimals, zone, theme, look, balance, results }),
    [name, symbol, decimals, zone, theme, look, balance, results],
  );
  const loaded = useRef(new Map<string, Promise<Around>>());
  // Asked of the session, which gives nothing from after its time.
  const load = useCallback(
    (trade: ClosedTrade, state = results) => {
      const { tf, before, limit } = frame(trade);
      const key = JSON.stringify([id, state.snapshot, trade.opening, tf, before, limit]);
      const known = loaded.current.get(key);
      if (known) return known;
      const asked = getCandles(symbol, tf, { before, limit }, new AbortController().signal, id, state.snapshot).then(({ candles, now }) => {
        if (now !== state.now) throw new Refusal("The replay changed. Reopen the report.", 412);
        return { tf, candles };
      });
      loaded.current.set(key, asked);
      asked.catch(() => loaded.current.delete(key));
      return asked;
    },
    [symbol, id, results],
  );
  const csv = (state: Results) => getFile(csvAddress(id, state.revision, zone, state.snapshot));
  const page = async () => {
    const exportState = async (state: Results) => {
      const [around, table] = await Promise.all([
        everyCandle(state.trades, (trade) => load(trade, state)),
        csv(state),
      ]);
      const content = await pageOf({ data: { ...data, results: state }, around, csv: { name: table.name, text: await table.file.text() } });
      return new Blob([content], { type: "text/html" });
    };
    try { return await exportState(results); }
    catch (error) {
      if (!(error instanceof Refusal && error.status === 412)) throw error;
      const { revision } = await getTrades(id);
      return exportState(await getResults(id, revision, zone, starts, new AbortController().signal));
    }
  };

  // The browser's own Back button leads back to the chart too.
  const closing = useRef(onClose);
  useEffect(() => void (closing.current = onClose));
  useEffect(() => {
    history.pushState("report", "");
    const back = () => closing.current();
    addEventListener("popstate", back);
    const app = document.getElementById("root")!;
    app.inert = true;
    return () => {
      removeEventListener("popstate", back);
      app.inert = false;
    };
  }, []);
  return createPortal(<Report data={data} load={load} csv={() => csv(results)} page={page} onClose={() => history.back()} />, document.body);
}
