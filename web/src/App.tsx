import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getSessions, getSymbols, type ClosedTrade, type SymbolInfo } from "./api";
import { Chart, type ChartHandle } from "./chart/Chart";
import type { View } from "./chart/History";
import { lookOf, type Look, type ThemeName } from "./chart/look";
import type { ChartType } from "./chart/types";
import { Drawings } from "./drawings/Drawings";
import { FavoritesBar } from "./drawings/FavoritesBar";
import { LeftBar } from "./drawings/LeftBar";
import { UndoRedo } from "./drawings/UndoRedo";
import * as format from "./format";
import { IndicatorButton } from "./indicators/IndicatorButton";
import { Indicators } from "./indicators/Indicators";
import { FAVORITES } from "./intervals";
import { recall, remember } from "./memory";
import type { Range } from "./ranges";
import { ReplayBar } from "./replay/ReplayBar";
import type { Clock } from "./replay/Clock";
import { PriceJump } from "./replay/PriceJump";
import { ReplayButton } from "./replay/ReplayButton";
import { SessionList } from "./replay/SessionList";
import { useReplay } from "./replay/useReplay";
import { BottomPanel } from "./results/BottomPanel";
import { startsOf, type Starts } from "./sessions";
import { Settings } from "./settings/Settings";
import { ChartTypes } from "./toolbar/ChartTypes";
import { GoTo } from "./toolbar/GoTo";
import { IntervalBox } from "./toolbar/IntervalBox";
import { Intervals } from "./toolbar/Intervals";
import { Ranges } from "./toolbar/Ranges";
import { SymbolButton } from "./toolbar/SymbolButton";
import { Timezone } from "./toolbar/Timezone";
import { OrderWindow, type Draft } from "./trading/OrderWindow";
import { Undo } from "./trading/Undo";
import { useDismiss } from "./toolbar/useDismiss";
import { useKeys } from "./toolbar/useKeys";
import { Watchlist } from "./watchlist/Watchlist";
import { DEFAULT_ZONE } from "./zones";

const toggleFullScreen = () =>
  void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

export function App() {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  // A new object for every choice, so choosing the same one again tries again after a problem.
  const [view, setView] = useState<View>();
  const [favorites, setFavorites] = useState(() => recall().favorites ?? FAVORITES);
  const [type, setType] = useState<ChartType>(() => recall().type ?? "candles");
  const [zone, setZone] = useState(() => recall().zone ?? DEFAULT_ZONE);
  const [theme, setTheme] = useState<ThemeName>(() => recall().theme ?? "setup");
  const [changes, setChanges] = useState(() => recall().changes ?? {});
  const [starts, setStarts] = useState(() => startsOf(recall().starts));
  const [labels, setLabels] = useState(() => recall().labels ?? true);
  const [settings, setSettings] = useState(false);
  const [listingSessions, setListingSessions] = useState(false);
  const [goingTo, setGoingTo] = useState(false);
  const [watching, setWatching] = useState(() => recall().watchlist ?? false);
  /** The open order window, of this clock's session. Every opening is a new object. */
  const [ordering, setOrdering] = useState<Draft & { clock?: Clock; count: number }>();
  const [panel, setPanel] = useState(() => recall().panel);
  const [drawings] = useState(() => new Drawings());
  const [indicators] = useState(() => new Indicators());
  const settingsBox = useRef<HTMLDivElement>(null);
  useDismiss(settingsBox, settings, () => setSettings(false));
  const sessionsBox = useRef<HTMLDivElement>(null);
  useDismiss(sessionsBox, listingSessions, () => setListingSessions(false));
  const chart = useRef<ChartHandle>(null);
  const look = useMemo(() => lookOf(theme, changes[theme]), [theme, changes]);
  const appearance = useMemo(
    () => ({ type, zone, theme, look, labels: labels ? starts : undefined }),
    [type, zone, theme, look, labels, starts],
  );
  const [problem, setProblem] = useState<string>();
  const replay = useReplay(view, setView, chart, zone, starts, symbols);

  useEffect(() => {
    const request = new AbortController();
    const { symbol, tf = "4h", replay: id } = recall();
    // An open replay goes on where it was, without showing anything newer first.
    const session = id === undefined ? undefined : getSessions(request.signal).then((all) => all.find((s) => s.id === id));
    Promise.all([getSymbols(request.signal), session])
      .then(async ([list, session]) => {
        const shown = list.find((s) => s.symbol === (session?.symbol ?? symbol)) ?? list[0];
        const clock = session && (await replay.resume(session, request.signal));
        setSymbols(list);
        setView({ symbol: shown, tf, clock });
        if (!session) remember({ replay: undefined });
      })
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
    // Only once, when the page opens.
  }, []);

  useLayoutEffect(() => void (document.documentElement.dataset.theme = theme), [theme]);
  useKeys({ "Shift+F": toggleFullScreen, "Alt+G": () => setGoingTo(true) });
  useKeys({ "Shift+ArrowDown": replay.togglePlay, "Shift+ArrowRight": replay.forward, "Shift+ArrowLeft": replay.back });

  const pickSymbol = (symbol: SymbolInfo) => {
    remember({ symbol: symbol.symbol });
    setView((old) => old && { symbol, tf: old.tf, clock: old.clock });
  };
  const pickInterval = useCallback((tf: string) => {
    remember({ tf });
    setView((old) => old && { symbol: old.symbol, tf, clock: old.clock });
  }, []);
  const pickRange = (range: Range, tf: string) => {
    remember({ tf });
    setView((old) => old && { symbol: old.symbol, tf, clock: old.clock, goto: { range } });
  };
  const goTo = (time: number) => {
    setGoingTo(false);
    setView((old) => old && { symbol: old.symbol, tf: old.tf, clock: old.clock, goto: { time } });
  };
  const showTrade = (trade: ClosedTrade) => {
    trading?.pause();
    // The times of fills are the ends of their minutes.
    goTo(trade.opened - 60);
  };
  const { trading } = replay;
  /** A tool was chosen, so a click on the chart no longer chooses where the replay starts. */
  const onTool = () => replay.selecting && replay.stopSelecting();
  const count = trading ? trading.account.positions.length + trading.account.orders.length : 0;
  const listing = trading !== undefined && (panel ?? count > 0);
  const togglePanel = () => {
    remember({ panel: !listing });
    setPanel(!listing);
  };
  const toggleWatchlist = () => {
    remember({ watchlist: !watching });
    setWatching(!watching);
  };
  const changeFavorites = (list: string[]) => {
    remember({ favorites: list });
    setFavorites(list);
  };
  const pickType = (type: ChartType) => {
    remember({ type });
    setType(type);
  };
  const pickZone = (zone: string) => {
    remember({ zone });
    setZone(zone);
  };
  const pickTheme = (theme: ThemeName) => {
    remember({ theme });
    setTheme(theme);
  };
  const changeStarts = (starts: Starts) => {
    remember({ starts });
    setStarts(starts);
  };
  const changeLabels = (labels: boolean) => {
    remember({ labels });
    setLabels(labels);
  };
  const changeLook = (own: Partial<Look>) => {
    const next = { ...changes, [theme]: own };
    remember({ changes: next });
    setChanges(next);
  };

  return (
    <div className={watching ? "screen watching" : "screen"}>
      <header className="top bar">
        {view && (
          <>
            <SymbolButton symbols={symbols} current={view.symbol} locked={view.clock !== undefined} onPick={pickSymbol} />
            <Intervals current={view.tf} favorites={favorites} onPick={pickInterval} onFavorites={changeFavorites} />
            <ChartTypes current={type} onPick={pickType} />
            <IndicatorButton indicators={indicators} />
            <ReplayButton replay={replay} zone={zone} />
            <UndoRedo drawings={drawings} />
            <div className="far-right">
              <div ref={settingsBox}>
                <button className="tool" title="Settings" aria-haspopup="dialog" aria-expanded={settings} onClick={() => setSettings(!settings)}>
                  <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
                    <path d="M9 5.5h10l5 8.5-5 8.5H9L4 14z" />
                    <circle cx="14" cy="14" r="3.5" />
                  </svg>
                </button>
                {settings && (
                  <Settings
                    theme={theme}
                    look={look}
                    changed={Object.keys(changes[theme] ?? {}).length > 0}
                    starts={starts}
                    labels={labels}
                    onStarts={changeStarts}
                    onLabels={changeLabels}
                    onTheme={pickTheme}
                    onChange={(part) => changeLook({ ...changes[theme], ...part })}
                    onReset={() => changeLook({})}
                    onClose={() => setSettings(false)}
                  />
                )}
              </div>
              <button className="tool" title="Full screen (Shift+F)" onClick={toggleFullScreen}>
                <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <path d="M6 11V6.5h5M17 6.5h5V11M22 17v4.5h-5M11 21.5H6V17" />
                </svg>
              </button>
              <button className="tool" title="Save image" onClick={() => chart.current?.saveImage()}>
                <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <path d="M5 9h4.5l2-2.5h5l2 2.5H23v12.5H5z" />
                  <circle cx="14" cy="15" r="3.5" />
                </svg>
              </button>
            </div>
          </>
        )}
      </header>
      <aside className="left bar">{view && <LeftBar drawings={drawings} onTool={onTool} />}</aside>
      {view ? (
        <Chart
          ref={chart}
          view={view}
          appearance={appearance}
          selecting={replay.selecting}
          onStart={replay.onStart}
          trading={trading}
          onOrder={(draft) => setOrdering((old) => ({ ...draft, clock: view.clock, count: (old?.count ?? 0) + 1 }))}
          drawings={drawings}
          indicators={indicators}
        >
          <FavoritesBar drawings={drawings} onTool={onTool} />
          {replay.open && <ReplayBar replay={replay} tf={view.tf} />}
          {trading && ordering && ordering.clock === view.clock && (
            <OrderWindow
              key={ordering.count}
              side={ordering.side}
              kind={ordering.kind}
              price={ordering.price}
              stop={ordering.stop}
              target={ordering.target}
              trading={trading}
              decimals={view.symbol.decimals}
              onPlaced={() => {
                setOrdering(undefined);
                // From now on it stays, so the chart doesn't change size with every trade.
                setPanel(panel ?? true);
              }}
              onClose={() => setOrdering(undefined)}
            />
          )}
        </Chart>
      ) : (
        <main className="chart">{problem && <p className="problem">{problem}</p>}</main>
      )}
      {view && <IntervalBox onPick={pickInterval} />}
      {view && goingTo && <GoTo view={view} last={replay.now === undefined ? view.symbol.last : replay.now - 60} zone={zone} onGo={goTo} onClose={() => setGoingTo(false)} />}
      {view && replay.asking === "start" && (
        <GoTo
          view={view}
          title="Start replay"
          timed
          last={view.symbol.last}
          from={replay.now}
          zone={zone}
          onGo={replay.beginAt}
          onClose={replay.stopAsking}
        />
      )}
      {view && replay.asking === "date" && replay.now !== undefined && (
        <GoTo
          view={view}
          title="Jump to a date"
          button="Jump"
          timed
          first={replay.now}
          last={view.symbol.last}
          from={replay.now}
          zone={zone}
          onGo={replay.jumpTo}
          onClose={replay.stopAsking}
        />
      )}
      {view && replay.asking === "price" && <PriceJump decimals={view.symbol.decimals} onJump={replay.jumpToPrice} onClose={replay.stopAsking} />}
      {replay.undoing && <Undo text={replay.undoing} onYes={replay.undo} onClose={replay.keepTrades} />}
      {view?.clock && trading && listing && (
        <BottomPanel key={view.clock.id} session={view.clock.id} trading={trading} decimals={view.symbol.decimals} zone={zone} starts={starts} onShow={showTrade} />
      )}
      <footer className="bottom bar">
        {view && <Ranges onPick={pickRange} onGoTo={() => setGoingTo(true)} />}
        {trading && (
          <button className="account" title="Positions, trades and results" aria-pressed={listing} onClick={togglePanel}>
            <span>Positions {trading.account.positions.length}</span>
            <span>Orders {trading.account.orders.length}</span>
            <span>Balance {format.money(trading.account.balance)}</span>
            <span>Equity {format.money(trading.account.equity)}</span>
          </button>
        )}
        <Timezone zone={zone} replay={replay.now} onPick={pickZone} />
      </footer>
      {view && watching && <Watchlist key={view.clock?.id} symbols={symbols} current={view.symbol} session={view.clock?.id} now={replay.now} onPick={pickSymbol} />}
      <aside className="right bar">
        {view && (
          <>
            <button className="tool" title="Watchlist" aria-pressed={watching} onClick={toggleWatchlist}>
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
                <path d="M7 4.5h14v19H7zM10 9.5h8M10 14h8M10 18.5h8" />
              </svg>
            </button>
            <div ref={sessionsBox}>
              <button className="tool" title="Sessions" aria-haspopup="dialog" aria-expanded={listingSessions} onClick={() => setListingSessions(!listingSessions)}>
                <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
                  <path d="M4.5 21.5v-15h6l2 2.5h11v12.5zM12 12.5v5.5l5-2.75z" />
                </svg>
              </button>
              {listingSessions && (
                <SessionList
                  symbols={symbols}
                  current={view.symbol}
                  open={view.clock?.id}
                  now={replay.now}
                  zone={zone}
                  onOpen={replay.openSaved}
                  onCloseReplay={replay.close}
                  onClose={() => setListingSessions(false)}
                />
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
