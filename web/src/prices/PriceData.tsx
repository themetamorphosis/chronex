import { useState } from "react";
import type { SymbolInfo } from "../api";
import * as format from "../format";
import { Icon } from "../Icon";
import * as icons from "../icons";
import { NameLogo } from "../Logo";
import { Uninstall } from "../settings/Uninstall";
import { amounts, PAIRS, timeLeft } from "./amounts";
import type { PriceFetch } from "./useFetch";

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
  const [pairs, setPairs] = useState(() => (symbols.length ? symbols : PAIRS).map((s) => s.symbol));
  const choices = amounts(Date.now() / 1000, pairs, Object.fromEntries(symbols.map((s) => [s.symbol, s.first])));
  // The first that brings something new. A new copy begins with three years.
  const [picked, setPicked] = useState(() => (symbols.length ? (choices.find((c) => !c.here) ?? choices.at(-1)!) : choices[1]).name);
  const { from } = choices.find((c) => c.name === picked)!;
  const running = state?.running ?? false;
  const share = state?.share ?? 0;
  const [pickedReady, setPickedReady] = useState<boolean>();
  /** Only a copy without prices can have the ready-made file. After a reload, what the server does counts. */
  const ready = !symbols.length && (running ? state!.ready : (pickedReady ?? state?.ready ?? false));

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
    if (!symbols.length && state?.ready) {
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
      {!symbols.length && (
        <div className="sources" role="group" aria-label="Where from">
          {[false, true].map((it) => (
            <button key={String(it)} className={it === ready ? "pick active" : "pick"} aria-pressed={it === ready} disabled={running} onClick={() => setPickedReady(it)}>
              {it ? "Ready-made file" : "Dukascopy"}
            </button>
          ))}
        </div>
      )}
      {ready ? (
        <p className="ready">EURUSD, everything since May 2003, in one file of about 161 MB. Much faster than Dukascopy. The newest days are added afterwards.</p>
      ) : (
        <>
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
          <div className="amounts" role="radiogroup" aria-label="How much history">
            {choices.map(({ name, size, here }) => (
              <button key={name} role="radio" aria-checked={name === picked} disabled={running} onClick={() => setPicked(name)}>
                <span>{name}</span>
                <span>{here ? "Already here" : `About ${size} MB`}</span>
              </button>
            ))}
          </div>
        </>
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
      <footer>
        <span>{ready ? "Dukascopy prices, from GitHub, free" : "From Dukascopy, free"}</span>
        {running ? (
          <button className="pick" disabled={state?.stopping || state?.stage === "saving"} onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="pick active" onClick={() => (ready ? startReady() : start(from, pairs))}>
            {ready ? "Download" : "Fetch"}
          </button>
        )}
      </footer>
      {onGone && <Uninstall onGone={onGone} />}
    </div>
  );
}
