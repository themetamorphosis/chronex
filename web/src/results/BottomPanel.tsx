import { useState } from "react";
import { csvAddress, type ClosedTrade } from "../api";
import type { Trading } from "../replay/useReplay";
import type { Starts } from "../sessions";
import { TradePanel } from "../trading/TradePanel";
import { Summary } from "./Summary";
import { Trades } from "./Trades";
import { useResults } from "./useResults";

interface Props {
  session: number;
  trading: Trading;
  decimals: number;
  zone: string;
  starts: Starts;
  onShow: (trade: ClosedTrade) => void;
}

const TABS = ["Positions", "Trades", "Results"] as const;

/** Under the chart: what is open, what is closed, and how it went. */
export function BottomPanel({ session, trading, decimals, zone, starts, onShow }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Positions");
  const { results, problem, setProblem, refresh } = useResults(session, trading.fills, zone, starts);
  return (
    <section className={tab === "Positions" ? "bottom-panel" : "bottom-panel tall"}>
      <header>
        <div role="tablist">
          {TABS.map((name) => (
            <button key={name} role="tab" aria-selected={name === tab} onClick={() => setTab(name)}>
              {name}
              {name === "Trades" && results && ` ${results.trades.length}`}
            </button>
          ))}
        </div>
        {problem && <span className="refused">{problem}</span>}
        {results && results.trades.length > 0 && (
          <a className="pick" href={csvAddress(session, zone)} download>
            Export CSV
          </a>
        )}
      </header>
      {tab === "Positions" && <TradePanel trading={trading} decimals={decimals} />}
      {tab !== "Positions" && (
        <div className="trade-panel" role="tabpanel" aria-label={tab}>
          {results && tab === "Trades" && (
            <Trades session={session} trades={results.trades} decimals={decimals} zone={zone} onShow={onShow} onSaved={refresh} onProblem={setProblem} />
          )}
          {results && tab === "Results" && <Summary results={results} zone={zone} />}
        </div>
      )}
    </section>
  );
}
