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
  const { results, problem, setFailed, refresh } = useResults(session, trading, zone, starts, tab === "Results");
  const address = csvAddress(session, trading.revision, zone);
  const explain = async (e: Error) => {
    setFailed(e.message);
    // It isn't as it is on screen any more.
    if (e instanceof Refusal && e.status === 412) await trading.check().catch(() => {});
  };
  const save = async () => {
    try {
      const { name, file } = await getFile(address);
      download(file, name);
      setFailed(undefined);
    } catch (e) {
      await explain(e as Error);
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
            <Trades session={session} trades={results.trades} decimals={decimals} zone={zone} onShow={onShow} onSaved={() => (setFailed(undefined), refresh())} onProblem={(e) => void explain(e)} />
          )}
          {results && tab === "Results" && <Summary results={results} zone={zone} />}
        </div>
      )}
    </section>
  );
}
