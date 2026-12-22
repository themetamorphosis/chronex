import { useEffect, useRef, useState, type RefObject } from "react";
import type { Side, SymbolInfo } from "../api";
import type { Prices } from "../chart/Prices";
import { ContextMenu } from "../toolbar/ContextMenu";
import { isTyping } from "../toolbar/useKeys";
import { useDrawings, type Drawings } from "./Drawings";
import { Hand } from "./Hand";
import type { Drawing, Pixel } from "./model";
import { Painter } from "./Painter";
import { StyleBar } from "./StyleBar";

/** How far below the first one a copy appears. */
const COPY = 24;

interface Props {
  drawings: Drawings;
  prices: Prices;
  /** The chart itself, with its axes. */
  box: RefObject<HTMLElement | null>;
  /** Of the candles on screen. */
  symbol: SymbolInfo;
  zone: string;
  /** Whether a click means something else right now. */
  resting: boolean;
  /** Shows what lies between two places on the chart. */
  onZoom: (from: Pixel, to: Pixel) => void;
  /** Opens the order window with the prices of a drawn position. Only while replaying. */
  onPosition?: (side: Side, prices: { entry: number; target: number; stop: number }) => void;
}

/** Connects the drawings with the chart, the mouse and the keyboard. */
export function DrawingLayer({ drawings, prices, box, symbol, zone, resting, onZoom, onPosition }: Props) {
  useDrawings(drawings);
  const painter = useRef<Painter>(null);
  const hand = useRef<Hand>(null);
  const [menu, setMenu] = useState<Pixel & { id: string }>();

  // It stays for as long as the chart does.
  useEffect(() => {
    const draws = new Painter(prices.shown, drawings, (price) => prices.priceText(price), (time) => prices.timeText(time));
    prices.attach(draws);
    const holds = new Hand(box.current!, draws, drawings, (at, id) => setMenu({ ...at, id }));
    holds.busyAt = (y) => prices.trades.near(y) !== undefined;
    painter.current = draws;
    hand.current = holds;
    const stop = drawings.subscribe(() => {
      if (!drawings.tool) draws.hover = undefined;
      draws.repaint();
    });
    draws.repaint();
    return () => {
      stop();
      holds.dispose();
    };
  }, [drawings, prices, box]);

  useEffect(() => {
    drawings.onZoom = (points) => {
      const [from, to] = points.map((point) => painter.current!.pixelOf(point));
      if (from && to) onZoom(from, to);
    };
  }, [drawings, onZoom]);

  useEffect(() => drawings.show(symbol.symbol), [drawings, symbol]);
  useEffect(() => {
    hand.current!.resting = resting;
    if (resting) drawings.pick();
  }, [drawings, resting]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (isTyping(e) || e.altKey) return;
      const control = e.ctrlKey || e.metaKey;
      const selected = drawings.current;
      // By the letter and not by the key's place, because on some keyboards Y and Z change places.
      const letter = e.key.toLowerCase();
      if (control && letter === "z") e.shiftKey ? drawings.redo() : drawings.undo();
      else if (control && letter === "y") drawings.redo();
      else if (!control && e.key === "Escape") return hand.current?.cancel();
      else if (!control && (e.key === "Delete" || e.key === "Backspace") && selected) drawings.remove([selected]);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [drawings]);

  const { current, draft, problem } = drawings;
  const asked = menu && current?.id === menu.id ? current : undefined;
  const copy = (drawing: Drawing) => drawings.copy(drawing.id, painter.current!.moved(drawing, 0, COPY));

  return (
    <>
      {current && !draft && (
        <StyleBar key={current.id} drawings={drawings} drawing={current} background={prices.shown()?.background ?? "#ffffff"} decimals={symbol.decimals} zone={zone} onPosition={onPosition} />
      )}
      {menu && asked && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(undefined)}
          groups={[
            [
              { title: "Copy", choose: () => copy(asked) },
              { title: "Bring to front", choose: () => drawings.bringToFront(asked.id) },
              { title: "Save as default", choose: () => drawings.saveAsDefault(asked) },
            ],
          ]}
        />
      )}
      {problem && <p className="drawing-problem">{problem}</p>}
    </>
  );
}
