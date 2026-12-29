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
import { Details } from "./Details";
import { ManagementButtons, ObjectTree, ORDER, Templates, Visibility, directions, type Panel } from "./DrawingManager";
import { RectangleSettings } from "./RectangleSettings";
import { PositionSettings } from "./PositionSettings";
import { toolOf } from "./tools";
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
  const [panel, setPanel] = useState<Panel>();
  const close = () => setPanel(undefined);
  const [menu, setMenu] = useState<Pixel & { id: string }>();

  // It stays for as long as the chart does.
  useEffect(() => {
    const draws = new Painter(prices.shown, drawings, (price) => prices.priceText(price), (time) => prices.timeText(time));
    prices.attach(draws);
    const holds = new Hand(box.current!, draws, drawings, (at, id) => setMenu({ ...at, id }));
    holds.busyAt = (y) => prices.trades.near(y) !== undefined;
    painter.current = draws;
    hand.current = holds;
    drawings.onEditText = (drawing) => {
      if (drawing.tool === "note") setPanel("Text");
      else setInline({ id: drawing.id, initial: drawing.style.text ?? "" });
    };
    drawings.onSettings = () => setPanel("Settings");
    const stop = drawings.subscribe(() => draws.repaint());
    draws.repaint();
    return () => {
      stop();
      drawings.onEditText = drawings.onSettings = undefined;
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
      if (document.querySelector("dialog[open]") || isTyping(e) || e.altKey || (e.target instanceof Element && e.target.closest("dialog"))) return;
      const control = e.ctrlKey || e.metaKey;
      const selected = drawings.current;
      if (!control && !e.shiftKey && /^Arrow(Up|Down|Left|Right)$/.test(e.key) && drawings.selection.size &&
          !drawings.draft && !drawings.tool && !resting && !document.querySelector("[role=menu], [role=dialog]")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        painter.current?.nudge(e.key);
        return;
      }
      if (!e.code.startsWith("Arrow") && !(e.shiftKey && e.code === "KeyF") && selected && toolOf(selected.tool)?.text && selected.tool !== "note" && painter.current?.isVisible(selected) && !drawings.isLocked(selected) && !drawings.tool && !control &&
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
      else if (control && letter === "g" && !drawings.draft && !drawings.tool) {
        const list = drawings.chosen;
        if (e.shiftKey && list.some((d) => d.style.group)) drawings.group(list);
        else if (!e.shiftKey && list.length > 1) drawings.group(list, "Group");
        else return;
      }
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
  const selected = drawings.chosen;
  const active = current && painter.current?.isVisible(current) ? current : undefined;
  const tf = prices.shown()?.tf;
  // Axis labels are cached independently from the shapes painted on each frame.
  useEffect(() => painter.current?.repaint(), [tf]);
  const settings = current && painter.current && { drawing: current, drawings, painter: painter.current, zone, decimals: symbol.decimals, close };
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
      {drawings.treeOpen && <ObjectTree drawings={drawings} open={setPanel} />}
      {panel === "Templates" && selected.length > 0 && <Templates drawings={drawings} list={selected} close={close} />}
      {panel === "Visibility" && selected.length > 0 && tf && <Visibility drawings={drawings} list={selected} tf={tf} close={close} />}
      {settings && (panel === "Settings" || panel === "Text") && (
        settings.drawing.tool === "rectangle" ?
          <RectangleSettings {...settings} initial={panel === "Text" ? "Text" : "Style"} background={prices.shown()?.background ?? "#ffffff"} /> :
        toolOf(settings.drawing.tool)?.side ? <PositionSettings {...settings} /> :
          <Details {...settings} openText={panel === "Text"} />
      )}
      {active && !draft && (
        <StyleBar key={active.id} open={(next) => setPanel(panel === next ? undefined : next)} drawings={drawings} drawing={active} background={prices.shown()?.background ?? "#ffffff"} onPosition={onPosition} />
      )}
      {group && !draft && (
        <div className="style-bar group-tools" role="toolbar" aria-label="Selected drawings">
          <strong>{chosen.length} selected</strong>
          <ManagementButtons open={setPanel}/>
          <button onClick={() => drawings.group(selected, selected.every((d) => d.style.group?.id && d.style.group.id === selected[0].style.group?.id) ? undefined : "Group")}>
            {selected.every((d) => d.style.group?.id && d.style.group.id === selected[0].style.group?.id) ? "Ungroup" : "Group"}
          </button>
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
            directions.map((key) => ({ title: ORDER[key], choose: () => drawings.reorder(selected, key) })),
            [
              { title: "Timeframe visibility…", choose: () => setPanel("Visibility") },
              { title: "Drawing templates…", choose: () => setPanel("Templates") },
              { title: "Object tree", choose: () => { if (!drawings.treeOpen) drawings.toggleTree(); } },
            ],
            current ? [
              { title: "Save as default", choose: () => drawings.saveAsDefault(current) },
              { title: "Settings…", choose: () => setPanel("Settings") },
            ] : [
              { title: "Group drawings", choose: () => drawings.group(selected, "Group") },
              ...(selected.some((d) => d.style.group) ? [{ title: "Ungroup", choose: () => drawings.group(selected) }] : []),
              ...(locked ? [] : [{ title: "Delete selected", choose: remove }]),
            ],
          ]}
        />
      )}
      {problem && <p className="drawing-problem">{problem}</p>}
    </>
  );
}
