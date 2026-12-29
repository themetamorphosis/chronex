import { useState } from "react";
import type { SymbolInfo } from "../api";
import * as format from "../format";
import { Icon } from "../Icon";
import * as icons from "../icons";
import { NameLogo } from "../Logo";
import { Uninstall } from "../settings/Uninstall";
import { amounts, PAIRS, READY_YEARS, timeLeft } from "./amounts";
import type { PriceFetch } from "./useFetch";

/** The pair that has ready-made files. */
const READY = "EUR_USD";

interface Props {
  symbols: SymbolInfo[];
  prices: PriceFetch;
  /** Without it the window stays: there is nothing else to see yet. */
  onClose?: () => void;
  /** Offers to uninstall the app, for as long as there are no Settings to do it in. Gets what is left of it. */
  onGone?: (left: string[]) => void;
}

/** How much history to have, and how far fetching it is. */
export function PriceData({ symbols, prices: { state, problem, start, startReady, stop }, onClose, onGone }: Props) {
  const [refresh, setRefresh] = useState(false);
  const [pickedReady, setPickedReady] = useState<boolean>();
  const running = state?.running ?? false;
  const share = state?.share ?? 0;
  const own = symbols.some((s) => s.symbol === READY);
  /** After a reload, what the server does counts. A new copy begins without a choice. */
  const ready = running ? state!.ready : (pickedReady ?? (state?.result ? state.ready : own || undefined));

  const [pairs, setPairs] = useState(() => (symbols.length ? symbols : PAIRS).map((s) => s.symbol));
  const firsts = Object.fromEntries(symbols.map((s) => [s.symbol, s.first]));
  const choices = ready ? amounts(Date.now() / 1000, [READY], firsts, READY_YEARS) : amounts(Date.now() / 1000, pairs, firsts);
  const [picked, setPicked] = useState<string>();
  // Else the first that brings something new. A new copy begins with three years of Dukascopy.
  const first = () => (symbols.length || ready ? (choices.find((c) => !c.here) ?? choices.at(-1)!) : choices[1]);
  const { name: chosen, from } = choices.find((c) => c.name === picked) ?? first();

  const toggle = (symbol: string) => setPairs(pairs.includes(symbol) ? pairs.filter((s) => s !== symbol) : [...pairs, symbol]);

  const doing = () => {
    if (state?.stopping) return "Stopping…";
    if (state?.stage === "looking") return ready ? "Connecting…" : "Looking at what is missing…";
    if (state?.stage === "saving") return "Saving the prices…";
    if (state?.waiting) return "The source is busy. It goes on by itself.";
    return state?.left == null ? "Working out the time…" : timeLeft(state.left);
  };
  const ended = () => {
    if (problem) return problem;
    if (state?.ready) {
      if (state.result === "done") return "Done. You have the newest upload.";
      if (state.result === "failed") return `It didn't finish. ${state.problem} Press Download to try again.`;
      if (state.result === "stopped") return "Stopped. Press Download to start again.";
    }
    if (state?.result === "failed") return `It didn't finish. ${state.problem} The finished days are kept: press Fetch to go on.`;
    if (state?.result === "stopped") return "Stopped. The finished days are kept: press Fetch to go on.";
    if (state?.result === "done") return "Done. The prices up to yesterday are here.";
  };

  return (
    <div className="price-data" role="dialog" aria-label="Price data">
      {!symbols.length && <NameLogo />}
      <header>
        <h2>{symbols.length ? "Price data" : "Get prices to start"}</h2>
        {onClose && (
          <button className="tool" title="Close" onClick={onClose}>
            <Icon path={icons.CLOSE} />
          </button>
        )}
      </header>
      {symbols.length > 0 && (
        <dl>
          {symbols.map((s) => (
            <div key={s.symbol}>
              <dt>{format.ticker(s.symbol)}</dt>
              <dd>
                {format.crosshairDate(s.first)} to {format.crosshairDate(s.last)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="sources" role="group" aria-label="Where from">
        {[false, true].map((it) => (
          <button key={String(it)} className={it === ready ? "pick active" : "pick"} aria-pressed={it === ready} disabled={running} onClick={() => setPickedReady(it)}>
            {it ? "Ready-made file" : "Dukascopy"}
          </button>
        ))}
      </div>
      {ready === false && (
        <div className="pairs" role="group" aria-label="Pairs">
          {PAIRS.map(({ symbol }) => (
            <button
              key={symbol}
              className={pairs.includes(symbol) ? "pick active" : "pick"}
              aria-pressed={pairs.includes(symbol)}
              // One always stays.
              disabled={running || (pairs.length === 1 && pairs[0] === symbol)}
              onClick={() => toggle(symbol)}
            >
              {format.ticker(symbol)}
            </button>
          ))}
        </div>
      )}
      {ready && own && !running && <label><input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} /> Re-download selected years to apply corrections</label>}
      {ready && <p className="ready">EURUSD up to the newest upload. Much faster than Dukascopy. Download again later to get the days that were added.</p>}
      {ready !== undefined && (
        <div className="amounts" role="radiogroup" aria-label="How much history">
          {choices.map(({ name, size, here }) => (
            <button key={name} role="radio" aria-checked={name === chosen} disabled={running} onClick={() => setPicked(name)}>
              <span>{name}</span>
              <span>{here ? "Already here" : `About ${size} MB`}</span>
            </button>
          ))}
        </div>
      )}
      {running && (
        <div className="fetching">
          <div className="track" role="progressbar" aria-label="Fetching prices" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share * 100)}>
            <div style={{ width: `${share * 100}%` }} />
          </div>
          <p>
            <span>{doing()}</span>
            <span>{Math.floor(share * 100)}%</span>
          </p>
        </div>
      )}
      {!running && ended() && <p className={problem || state?.result === "failed" ? "refused" : undefined}>{ended()}</p>}
      {ready !== undefined && (
        <footer>
          <span>{ready ? "Dukascopy prices, from GitHub, free" : "From Dukascopy, free"}</span>
          {running ? (
            <button className="pick" disabled={state?.stopping || state?.stage === "saving"} onClick={stop}>
              Stop
            </button>
          ) : (
            <button className="pick active" onClick={() => (ready ? startReady(from, refresh) : start(from, pairs))}>
              {ready ? "Download" : "Fetch"}
            </button>
          )}
        </footer>
      )}
      {onGone && <Uninstall onGone={onGone} />}
    </div>
  );
}
