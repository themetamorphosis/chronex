import { useEffect, useRef, useState, type RefObject } from "react";
import type { Side, SymbolInfo } from "../api";
import { PriceButton } from "../chart/PriceButton";
import type { Prices } from "../chart/Prices";
import { ContextMenu } from "../toolbar/ContextMenu";
import { isTyping } from "../toolbar/useKeys";
import { useDrawings, type Drawings } from "./Drawings";
import { InlineLabel } from "./InlineLabel";
import { Hand } from "./Hand";
import type { Pixel } from "./model";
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
  onPrice?: (at: Pixel, price: number) => void;
  /** Shows what lies between two places on the chart. */
  onZoom: (from: Pixel, to: Pixel) => void;
  /** Opens the order window with the prices of a drawn position. Only while replaying. */
  onPosition?: (side: Side, prices: { entry: number; target: number; stop: number }) => void;
}

/** Connects the drawings with the chart, the mouse and the keyboard. */
export function DrawingLayer({ drawings, prices, box, symbol, zone, resting, onPrice, onZoom, onPosition }: Props) {
  useDrawings(drawings);
  const painter = useRef<Painter>(null);
  const hand = useRef<Hand>(null);
  const [inline, setInline] = useState<{ id: string; initial: string }>();
  const [menu, setMenu] = useState<Pixel & { id: string }>();

  // It stays for as long as the chart does.
  useEffect(() => {
    const draws = new Painter(prices.shown, drawings, (price) => prices.priceText(price), (time) => prices.timeText(time));
    prices.attach(draws);
    const holds = new Hand(box.current!, draws, drawings, (at, id) => setMenu({ ...at, id }));
    holds.busyAt = (y) => prices.trades.near(y) !== undefined;
    painter.current = draws;
    hand.current = holds;
    const stop = drawings.subscribe(() => draws.repaint());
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

  const crosshair = resting || !!drawings.tool || drawings.cursor === "Cross" || drawings.cursor === "Dot";
  useEffect(() => prices.showCrosshair(crosshair), [prices, crosshair]);
  useEffect(() => {
    hand.current?.refreshCursor();
  }, [drawings.tool, drawings.cursor, drawings.selection, drawings.options.lockAll, drawings.current?.locked, drawings.options.magnet, drawings.options.strength]);

  useEffect(() => drawings.show(symbol.symbol), [drawings, symbol]);
  useEffect(() => {
    hand.current!.resting = resting;
    if (resting) drawings.pick();
  }, [drawings, resting]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (isTyping(e) || e.altKey || (e.target instanceof Element && e.target.closest("dialog"))) return;
      const control = e.ctrlKey || e.metaKey;
      const selected = drawings.current;
      if (!control && !e.shiftKey && /^Arrow(Up|Down|Left|Right)$/.test(e.key) && drawings.selection.size &&
          !drawings.draft && !drawings.tool && !resting && !document.querySelector("[role=menu], [role=dialog]")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        painter.current?.nudge(e.key);
        return;
      }
      if (selected?.tool === "rectangle" && painter.current?.isVisible(selected) && !drawings.isLocked(selected) && !drawings.tool && !control &&
          !drawings.draft && !document.querySelector("dialog[open], [role=dialog]") &&
          e.target === document.body && (e.key === "Enter" || e.key === "F2" || e.key.length === 1)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setInline({ id: selected.id, initial: e.key.length === 1 ? e.key : selected.style.text ?? "" });
        return;
      }
      // By the letter and not by the key's place, because on some keyboards Y and Z change places.
      const letter = e.key.toLowerCase();
      if (control && letter === "z") e.shiftKey ? drawings.redo() : drawings.undo();
      else if (control && letter === "y") drawings.redo();
      else if (!control && e.key === "Escape") return hand.current?.cancel();
      else if (!control && (e.key === "Delete" || e.key === "Backspace") && drawings.selection.size) {
        const list = drawings.chosen.filter((d) => painter.current?.isVisible(d));
        if (list.length && !list.some(drawings.isLocked)) drawings.remove(list);
      }
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", press, true);
    return () => document.removeEventListener("keydown", press, true);
  }, [drawings, resting]);

  const { current, draft, problem } = drawings;
  const chosen = drawings.chosen.filter((d) => painter.current?.isVisible(d));
  const group = drawings.selection.size > 1 && chosen.length > 0;
  const locked = chosen.some(drawings.isLocked);
  const copy = () => drawings.commit(drawings.copies(chosen).map((d) => ({ ...d, points: painter.current!.moved(d, 0, COPY) })));
  const remove = () => drawings.remove(chosen);

  return (
    <>
      {onPrice && !resting && !drawings.tool && !draft && crosshair && !menu && (
        <PriceButton box={box} painter={painter} onPrice={onPrice} />
      )}
      {inline && current?.id === inline.id && !draft && painter.current?.isVisible(current) && (
        <InlineLabel key={`inline-${inline.id}`} painter={painter.current} drawings={drawings} drawing={current} initial={inline.initial} close={() => setInline(undefined)} />
      )}
      {current && !draft && (
        <StyleBar key={current.id} painter={painter.current!} onInline={() => setInline({ id: current.id, initial: current.style.text ?? "" })} drawings={drawings} drawing={current} background={prices.shown()?.background ?? "#ffffff"} decimals={symbol.decimals} zone={zone} onPosition={onPosition} />
      )}
      {group && !draft && (
        <div className="style-bar group-tools" role="toolbar" aria-label="Selected drawings">
          <strong>{chosen.length} selected</strong>
          <button onClick={copy}>Copy</button>
          <button disabled={locked} onClick={remove}>Delete</button>
          <button onClick={() => drawings.select()}>Deselect</button>
        </div>
      )}
      {menu && drawings.selection.has(menu.id) && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(undefined)}
          groups={[
            [{ title: "Copy", choose: copy }],
            current ? [
              { title: "Bring to front", choose: () => drawings.bringToFront(current.id) },
              { title: "Save as default", choose: () => drawings.saveAsDefault(current) },
            ] : locked ? [] : [{ title: "Delete selected", choose: remove }],
          ]}
        />
      )}
      {problem && <p className="drawing-problem">{problem}</p>}
    </>
  );
}
