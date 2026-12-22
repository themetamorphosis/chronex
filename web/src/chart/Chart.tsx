import { createChart, PriceScaleMode, type IChartApi } from "lightweight-charts";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import * as format from "../format";
import { recall, remember, type Axis } from "../memory";
import { useKeys } from "../toolbar/useKeys";
import { History, type Pointed, type View } from "./History";
import { Legend } from "./Legend";
import { CHART, START } from "./look";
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
}

interface Props {
  view: View;
  appearance: Appearance;
  ref: Ref<ChartHandle>;
}

export function Chart({ view, appearance, ref }: Props) {
  const main = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi>(null);
  const history = useRef<History>(null);
  const [axis, setAxis] = useState<Axis>(() => recall().axis ?? { mode: "regular", invert: false });
  /** Whether the prices fit the screen, looked up when the menu opens. */
  const [menu, setMenu] = useState<{ auto: boolean }>();
  const [pointed, setPointed] = useState<Pointed>();
  const [problem, setProblem] = useState<string>();
  const start = useRef({ axis, appearance });

  useEffect(() => {
    const made = createChart(box.current!, CHART);
    made.priceScale("right").applyOptions(axisOptions(start.current.axis));
    const prices = new Prices(made, start.current.appearance);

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
  useEffect(() => void history.current?.open(view), [view]);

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
  }));

  return (
    <main ref={main} className="chart" style={{ background: appearance.look.background }}>
      <div
        ref={box}
        className="canvas"
        onContextMenu={(e) => {
          const axisWidth = chart.current!.priceScale("right").width();
          if (e.clientX < box.current!.getBoundingClientRect().right - axisWidth) return;
          e.preventDefault();
          if (!menu) toggleMenu();
        }}
      />
      {pointed && <Legend {...pointed} />}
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
      {problem && <p className="problem">{problem}</p>}
    </main>
  );
}
