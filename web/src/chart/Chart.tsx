import { PriceScaleMode, type IChartApi, type MouseEventParams } from "lightweight-charts";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { DrawingLayer } from "../drawings/DrawingLayer";
import type { Drawings } from "../drawings/Drawings";
import { IndicatorLayer } from "../indicators/IndicatorLayer";
import { useIndicators, type Indicators } from "../indicators/Indicators";
import * as format from "../format";
import { recall, remember, type Axis } from "../memory";
import type { Move, Side } from "../api";
import type { Clock } from "../replay/Clock";
import type { Trading } from "../replay/useReplay";
import { BUY, HORIZONTAL_LINE, REPLAY, RESET, SELL, SETTINGS } from "../icons";
import { ContextMenu, type Item } from "../toolbar/ContextMenu";
import { useKeys } from "../toolbar/useKeys";
import { fitting } from "../trading/lines";
import type { Draft } from "../trading/OrderWindow";
import { Quotes } from "../trading/Quotes";
import { TradeLayer } from "../trading/TradeLayer";
import { History, type Pointed, type Start, type View } from "./History";
import { Legend } from "./Legend";
import { CHART, START } from "./look";
import { makeChart } from "./timeScale";
import { PriceMenu } from "./PriceMenu";
import { Prices, type Appearance } from "./Prices";
import { saveImage } from "./saveImage";

const SAVE_AFTER_MS = 300;
const MODES = {
  regular: PriceScaleMode.Normal,
  percent: PriceScaleMode.Percentage,
  logarithmic: PriceScaleMode.Logarithmic,
};
const axisOptions = ({ mode, invert }: Axis) => ({ mode: MODES[mode], invertScale: invert });

export interface ChartHandle {
  saveImage: () => void;
  /** Moves the replay clock. Tells whether it moved. */
  move: (clock: Clock, how: Move, room?: number, undo?: string) => Promise<boolean>;
  /** Loads the candles again. */
  refresh: () => Promise<void>;
  tell: (problem?: string) => void;
}

interface Props {
  view: View;
  appearance: Appearance;
  /** Whether moving it ends softly. */
  smooth: boolean;
  keepLeft: boolean;
  /** Whether a click chooses where the replay starts. */
  selecting: boolean;
  onStart: (start: Start) => void;
  /** Only while replaying. */
  trading?: Trading;
  /** Opens the order window. */
  onOrder: (draft: Draft) => void;
  drawings: Drawings;
  indicators: Indicators;
  onSettings: () => void;
  /** What floats over the chart. */
  children?: ReactNode;
  ref: Ref<ChartHandle>;
}

export function Chart({ view, appearance, smooth, keepLeft, selecting, onStart, trading, onOrder, drawings, indicators, onSettings, children, ref }: Props) {
  const main = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi>(null);
  const history = useRef<History>(null);
  const drawn = useRef<Prices>(null);
  const [axis, setAxis] = useState<Axis>(() => recall().axis ?? { mode: "regular", invert: false });
  /** Whether the prices fit the screen, looked up when the menu opens. */
  const [menu, setMenu] = useState<{ auto: boolean }>();
  const [pointed, setPointed] = useState<Pointed>();
  const [problem, setProblem] = useState<string>();
  const [candleMenu, setCandleMenu] = useState<{ x: number; y: number; start?: Start; price?: number; quick?: boolean }>();
  const used = useIndicators(indicators).length;
  const start = useRef({ axis, appearance });

  useEffect(() => {
    const { chart: made, scale } = makeChart(box.current!, CHART);
    made.priceScale("right").applyOptions(axisOptions(start.current.axis));
    const prices = new Prices(made, scale, start.current.appearance);

    let timer: number | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = undefined;
      remember({ place: shown.whereAmI(), prices: shown.whichPrices() });
    };
    const saveSoon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(save, SAVE_AFTER_MS);
    };
    const saveNow = () => timer !== undefined && save();
    const events = { onPoint: setPointed, onMove: saveSoon, onProblem: setProblem };
    const memory = recall();
    const shown = new History(made, prices, box.current!, events, memory.place ?? START, memory.prices);
    chart.current = made;
    history.current = shown;
    drawn.current = prices;
    window.addEventListener("pagehide", saveNow);
    // The chart doesn't tell when the price axis is dragged or double-clicked.
    window.addEventListener("mouseup", saveSoon);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      window.removeEventListener("mouseup", saveSoon);
      saveNow();
      chart.current = history.current = null;
      shown.dispose();
      prices.dispose();
      made.remove();
    };
  }, []);

  useEffect(() => history.current?.restyle(appearance), [appearance]);
  useEffect(() => {
    if (history.current) history.current.motion.smooth = smooth;
  }, [smooth]);
  useEffect(() => {
    if (history.current) history.current.keepLeft = keepLeft;
  }, [keepLeft]);
  useEffect(() => {
    // Its candle may not be there any more.
    setCandleMenu(undefined);
    void history.current?.open(view);
  }, [view]);

  useEffect(() => {
    const [made, shown] = [chart.current, history.current];
    if (!selecting || !made || !shown) return;
    const move = ({ point }: MouseEventParams) => shown.cut(point);
    const click = ({ point }: MouseEventParams) => {
      const start = point && shown.startAt(point.x);
      if (start) onStart(start);
    };
    // The blue line takes the place of the crosshair's.
    made.applyOptions({ crosshair: { vertLine: { visible: false } } });
    made.subscribeCrosshairMove(move);
    made.subscribeClick(click);
    return () => {
      made.unsubscribeCrosshairMove(move);
      made.unsubscribeClick(click);
      made.applyOptions({ crosshair: { vertLine: { visible: true } } });
      shown.cut();
    };
  }, [selecting, onStart]);

  const changeAxis = (part: Partial<Axis>) => {
    const next = { ...axis, ...part };
    const scale = chart.current?.priceScale("right");
    scale?.applyOptions(axisOptions(next));
    // A range chosen on one kind of axis means nothing on another.
    if (next.mode !== axis.mode) scale?.setAutoScale(true);
    remember({ axis: next, prices: history.current?.whichPrices() });
    setAxis(next);
  };
  const setAuto = (auto: boolean) => {
    chart.current?.priceScale("right").setAutoScale(auto);
    remember({ prices: history.current?.whichPrices() });
  };
  const toggleMenu = () => setMenu(menu ? undefined : { auto: chart.current!.priceScale("right").options().autoScale });

  useKeys({
    "Alt+I": () => changeAxis({ invert: !axis.invert }),
    "Alt+P": () => changeAxis({ mode: axis.mode === "percent" ? "regular" : "percent" }),
    "Alt+L": () => changeAxis({ mode: axis.mode === "logarithmic" ? "regular" : "logarithmic" }),
    "Alt+R": () => history.current?.reset(),
  });
  useImperativeHandle(ref, () => ({
    saveImage: () => saveImage(chart.current!, main.current!, `${format.ticker(view.symbol.symbol)}_${view.tf}`),
    move: async (clock, how, room, undo) => (await history.current?.move(clock, how, room, undo)) ?? false,
    refresh: async () => history.current?.refresh(),
    tell: setProblem,
  }));

  const { decimals } = view.symbol;
  const ordersAt = (price: number) =>
    fitting(price, trading!.quotes.bid, trading!.quotes.ask).map(({ side, kind }): Item => ({
      title: `${format.sideName(side)} ${kind} ${format.price(price, decimals)}`,
      icon: side === "buy" ? BUY : SELL,
      choose: () => onOrder({ side, kind, price }),
    }));
  const copyPrice = (price: string) =>
    navigator.clipboard.writeText(price).then(
      () => setProblem(undefined),
      () => setProblem("The browser didn't allow copying the price"),
    );
  /** What a right click offers here. */
  const offers = ({ start, price }: { start?: Start; price?: number }): Item[][] => {
    const text = price === undefined ? undefined : format.price(price, decimals);
    return [
      [{ title: "Reset chart view", icon: RESET, keys: "Alt + R", choose: () => history.current?.reset() }],
      text ? [{ title: `Copy price ${text}`, choose: () => void copyPrice(text) }] : [],
      [...(trading && price ? ordersAt(price) : []), ...(start ? [{ title: "Replay from here", icon: REPLAY, choose: () => onStart(start) }] : [])],
      used ? [{ title: used === 1 ? "Remove 1 indicator" : `Remove ${used} indicators`, choose: () => indicators.clear() }] : [],
      [{ title: "Settings…", icon: SETTINGS, choose: onSettings }],
    ];
  };

  const quickActions = (price: number): Item[][] => {
    const text = format.price(price, decimals);
    return [
      [{ title: `Horizontal line at ${text}`, icon: HORIZONTAL_LINE, choose: () => {
        const shown = drawn.current?.shown();
        if (!shown || shown.symbol !== drawings.symbol) return;
        drawings.pick("horizontal-line");
        drawings.sketch(drawings.start("horizontal-line", [{ time: shown.candles.at(-1)![0], price }]));
        drawings.finish();
        drawings.pick();
      } }],
      trading ? ordersAt(price) : [],
      [{ title: `Copy price ${text}`, choose: () => void copyPrice(text) }],
    ];
  };

  const placePosition = (side: Side, { entry, target, stop }: { entry: number; target: number; stop: number }) => {
    const { bid, ask } = trading!.quotes;
    // At exactly the current price no order can wait.
    const kind = fitting(entry, bid, ask).find((order) => order.side === side)?.kind ?? "market";
    onOrder({ side, kind, price: entry, target, stop });
  };

  return (
    <main ref={main} className="chart" style={{ background: appearance.look.background }}>
      <div
        ref={box}
        className="canvas"
        onContextMenu={(e) => {
          const axisWidth = chart.current!.priceScale("right").width();
          const { left, top, right, bottom } = box.current!.getBoundingClientRect();
          // Everything here is about prices, and the panes of indicators have none.
          if (e.clientY - top > chart.current!.paneSize().height && e.clientY <= bottom - chart.current!.timeScale().height()) return e.preventDefault();
          if (e.clientX < right - axisWidth) {
            const start = history.current!.startAt(e.clientX - left, true);
            const price = drawn.current!.trades.priceAt(e.clientY - top);
            if (e.clientY > bottom - chart.current!.timeScale().height()) return;
            e.preventDefault();
            setCandleMenu({ x: e.clientX - left, y: e.clientY - top, start, price: price && Number(price.toFixed(decimals)) });
            return;
          }
          e.preventDefault();
          if (!menu) toggleMenu();
        }}
      />
      {pointed && <Legend {...pointed} />}
      {pointed && (
        <IndicatorLayer indicators={indicators} chart={chart.current!} prices={drawn.current!} tf={pointed.tf} time={pointed.candle?.[0]} low={trading !== undefined} onResize={(change) => history.current?.hold(change)} />
      )}
      {pointed && (
        <DrawingLayer drawings={drawings} prices={drawn.current!} box={box} symbol={pointed.symbol} zone={appearance.zone} resting={selecting} onPrice={candleMenu || menu ? undefined : (at, price) => setCandleMenu({ ...at, price, quick: true })} onZoom={(from, to) => history.current?.zoom(from, to)} onPosition={trading && placePosition} />
      )}
      {pointed && trading && (
        <>
          <TradeLayer lines={drawn.current!.trades} box={box} trading={trading} decimals={decimals} selecting={selecting} />
          <Quotes quotes={trading.quotes} decimals={decimals} onOrder={(side) => onOrder({ side, kind: "market" })} />
        </>
      )}
      {pointed && (
        <PriceMenu
          axis={axis}
          auto={menu?.auto}
          onToggle={toggleMenu}
          onClose={() => setMenu(undefined)}
          onAxis={changeAxis}
          onAuto={setAuto}
        />
      )}
      {candleMenu && <ContextMenu x={candleMenu.x} y={candleMenu.y} groups={candleMenu.quick && candleMenu.price ? quickActions(candleMenu.price) : offers(candleMenu)} onClose={() => setCandleMenu(undefined)} />}
      {children}
      {problem && <p className="problem">{problem}</p>}
    </main>
  );
}
