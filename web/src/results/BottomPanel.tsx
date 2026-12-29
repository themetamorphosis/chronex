import { useState } from "react";
import { csvAddress, getFile, getResults, getSession, Refusal, type ClosedTrade, type Results, type Session } from "../api";
import type { Look, ThemeName } from "../chart/look";
import { download } from "../chart/saveImage";
import type { Trading } from "../replay/useReplay";
import { SessionReport } from "../report/SessionReport";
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
  theme: ThemeName;
  look: Look;
  onShow: (trade: ClosedTrade) => void;
}

const TABS = ["Positions", "Trades", "Results"] as const;

/** Under the chart: what is open, what is closed, and how it went. */
export function BottomPanel({ session, trading, decimals, zone, starts, theme, look, onShow }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Positions");
  const { results, problem, setFailed, refresh } = useResults(session, trading, zone, starts, tab === "Results");
  const [report, setReport] = useState<{ session: Session; results: Results }>();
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
  const openReport = async () => {
    trading.pause();
    try {
      const data = await trading.inTurn(async ({ revision }) => {
        const info = await getSession(session);
        const latest = await getResults(session, revision, zone, starts, new AbortController().signal);
        return { session: info, results: latest };
      });
      setReport(data);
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
        {results && results.trades.length > 0 && tab === "Results" && (
          <button className="pick open-report" onClick={() => void openReport()}>
            Report
          </button>
        )}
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
      {report && report.results.trades.length > 0 && (
        <SessionReport starts={starts} session={report.session} results={report.results} decimals={decimals} zone={zone} theme={theme} look={look} onClose={() => setReport(undefined)} />
      )}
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
