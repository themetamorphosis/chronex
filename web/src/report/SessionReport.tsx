import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { getCandles, type ClosedTrade, type Results, type Session } from "../api";
import type { Look, ThemeName } from "../chart/look";
import * as format from "../format";
import { frame, type Around, type ReportData } from "./model";
import { Report } from "./Report";
import { everyCandle, pageOf } from "./save";

interface Props {
  session: Session;
  results: Results;
  decimals: number;
  zone: string;
  theme: ThemeName;
  look: Look;
  csv: () => Promise<{ name: string; file: Blob }>;
  onClose: () => void;
}

/** The report of the open session, over the chart. */
export function SessionReport({ session, results, decimals, zone, theme, look, csv, onClose }: Props) {
  const { id, name, symbol, balance } = session;
  const data = useMemo<ReportData>(
    () => ({ name, symbol: format.ticker(symbol), decimals, zone, theme, look, balance, results }),
    [name, symbol, decimals, zone, theme, look, balance, results],
  );
  const loaded = useRef(new Map<number, Promise<Around>>());
  // Asked of the session, which gives nothing from after its time.
  const load = useCallback(
    (trade: ClosedTrade) => {
      const known = loaded.current.get(trade.opening);
      if (known) return known;
      const { tf, before, limit } = frame(trade);
      const asked = getCandles(symbol, tf, { before, limit }, new AbortController().signal, id).then(({ candles }) => ({ tf, candles }));
      loaded.current.set(trade.opening, asked);
      asked.catch(() => loaded.current.delete(trade.opening));
      return asked;
    },
    [symbol, id],
  );
  const page = async () => {
    const [around, table] = await Promise.all([everyCandle(results.trades, load), csv()]);
    const content = await pageOf({ data, around, csv: { name: table.name, text: await table.file.text() } });
    return new Blob([content], { type: "text/html" });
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
  return createPortal(<Report data={data} load={load} csv={csv} page={page} onClose={() => history.back()} />, document.body);
}
