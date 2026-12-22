import type { IChartApi } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import type { Prices } from "../chart/Prices";
import * as format from "../format";
import { useIndicators, type Indicators } from "./Indicators";
import { IndicatorSettings } from "./IndicatorSettings";
import { isShown, KINDS, type Indicator } from "./kinds";
import { Overlay } from "./Overlay";
import { Panes } from "./Panes";
import { Values } from "./Values";

interface Props {
  indicators: Indicators;
  chart: IChartApi;
  prices: Prices;
  /** Of the candles on screen. */
  tf: string;
  /** The start of the candle that the legend describes. */
  time?: number;
  /** Whether the Sell and Buy buttons are above the legend. */
  low: boolean;
  /** Does what can change the size of the axes. */
  onResize: (change: () => void) => void;
}

/** Connects the indicators with the chart, and writes their names and values on it. */
export function IndicatorLayer({ indicators, chart, prices, tf, time, low, onResize }: Props) {
  const list = useIndicators(indicators);
  const [, setVersion] = useState(0);
  const [tops, setTops] = useState<Map<number, number>>(new Map());
  const [editing, setEditing] = useState<Indicator>();
  const values = useRef<Values>(null);
  const resize = useRef(onResize);
  useEffect(() => void (resize.current = onResize));

  // It stays for as long as the chart does.
  useEffect(() => {
    const tell = () => setVersion((version) => version + 1);
    const known = new Values(prices.current, indicators, (from) => {
      resize.current(() => panes.draw(from));
      overlay.repaint();
      tell();
    });
    const panes = new Panes(chart, prices.current, (i) => prices.timeOf(i), indicators, known);
    let last = "";
    const measure = () => {
      const tops = panes.tops();
      const text = JSON.stringify([...tops]);
      if (text === last) return;
      last = text;
      // Not while the chart is drawing itself.
      queueMicrotask(() => setTops(tops));
    };
    const overlay = new Overlay(prices.current, indicators, known, measure);
    let emptied = true;
    const empty = () => {
      emptied = true;
      panes.empty();
    };
    const changed = () => {
      // After going back, nothing from later may stay.
      if (known.update()) empty();
      if (emptied) panes.draw();
      emptied = false;
    };
    prices.follow({ empty, changed, overlay });
    const apply = () => {
      known.update();
      resize.current(() => panes.restyle());
      overlay.repaint();
    };
    values.current = known;
    apply();
    const stop = indicators.subscribe(apply);
    const release = () => panes.saveHeights();
    window.addEventListener("mouseup", release);
    return () => {
      stop();
      window.removeEventListener("mouseup", release);
      known.dispose();
    };
  }, [indicators, chart, prices]);

  const { decimals } = prices.current() ?? { decimals: 5 };
  const legend = (it: Indicator) => (
    <LegendLine
      key={it.id}
      indicator={it}
      decimals={decimals}
      row={time !== undefined && isShown(it, tf) ? values.current?.row(it.id, time) : undefined}
      onHide={() => indicators.change(it.id, { hidden: !it.hidden })}
      onSettings={() => setEditing(it)}
      onRemove={() => indicators.remove(it.id)}
    />
  );
  const inPane = (it: Indicator) => KINDS[it.kind].pane !== undefined;
  const edited = editing && list.find((it) => it.id === editing.id);
  const problem = values.current?.problem;

  return (
    <>
      <div className="indicator-legend" style={{ top: low ? 70 : 32 }}>
        {list.filter((it) => !inPane(it)).map(legend)}
      </div>
      {list.filter(inPane).map((it) => {
        const top = tops.get(it.id);
        return (
          top !== undefined && (
            <div key={it.id} className="indicator-legend" style={{ top: top + 4 }}>
              {legend(it)}
            </div>
          )
        );
      })}
      {editing && edited && (
        <IndicatorSettings
          key={edited.id}
          indicator={edited}
          onChange={(part) => indicators.change(edited.id, part)}
          onCancel={() => {
            indicators.change(editing.id, editing);
            setEditing(undefined);
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
      {problem && <p className="problem">{problem}</p>}
    </>
  );
}

interface LineProps {
  indicator: Indicator;
  decimals: number;
  row?: (number | null)[];
  onHide: () => void;
  onSettings: () => void;
  onRemove: () => void;
}

const EYE = "M3.5 14S7.5 7.5 14 7.5 24.5 14 24.5 14 20.5 20.5 14 20.5 3.5 14 3.5 14M17.5 14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0";

function LegendLine({ indicator, decimals, row, onHide, onSettings, onRemove }: LineProps) {
  const { kind, settings, hidden } = indicator;
  const { name, pane, plots } = KINDS[kind];
  const digits = pane?.digits ?? decimals;
  const title = name(settings);
  const button = (label: string, path: string, onClick: () => void) => (
    <button title={label} aria-label={`${label} ${title}`} onClick={onClick}>
      <svg width="20" height="20" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </button>
  );
  return (
    <div className={hidden ? "line hidden" : "line"}>
      <span className="name">{title}</span>
      {plots.map(({ show, color, below }, i) => {
        const value = row?.[i];
        if (value === null || value === undefined || (show && !settings[show])) return null;
        const ink = settings[below && value < 0 ? below : color] as string;
        return (
          <span key={i} style={{ color: ink.slice(0, 7) }}>
            {format.price(value, digits).replace("-", "\u2212")}
          </span>
        );
      })}
      <span className="buttons">
        {button(hidden ? "Show" : "Hide", hidden ? `${EYE}M5 23L23 5` : EYE, onHide)}
        {button("Settings", "M9 5.5h10l5 8.5-5 8.5H9L4 14zM17.5 14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0", onSettings)}
        {button("Remove", "M5.5 8.5h17M11 8V5.5h6V8M7.5 8.5l1 14h11l1-14", onRemove)}
      </span>
    </div>
  );
}
