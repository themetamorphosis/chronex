import { useState } from "react";
import { csvAddress, getFile, Refusal, type ClosedTrade } from "../api";
import { download } from "../chart/saveImage";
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
  const { results, problem, setProblem, refresh } = useResults(session, trading, zone, starts);
  const address = csvAddress(session, trading.revision, zone);
  const save = async () => {
    try {
      const { name, file } = await getFile(address);
      download(file, name);
      setProblem(undefined);
    } catch (e) {
      if (e instanceof Refusal && e.status === 412) await trading.check().catch(() => {});
      setProblem((e as Error).message);
    }
  };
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
          <a
            className="pick"
            href={address}
            download
            onClick={(e) => {
              e.preventDefault();
              void save();
            }}
          >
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
