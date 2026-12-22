import { useRef, useState, type MouseEvent as Press } from "react";
import { useDrawings, type Drawings } from "./Drawings";
import { Icon } from "../Icon";
import { nameOf } from "./LeftBar";
import type { Pixel } from "./model";
import { toolOf } from "./tools";

/** Where it is in the user's setup. */
const START: Pixel = { x: 401, y: 57 };

/** The favorite tools, floating over the chart. `onTool` is called when one is chosen, before the chart listens to it. */
export function FavoritesBar({ drawings, onTool }: { drawings: Drawings; onTool: () => unknown }) {
  useDrawings(drawings);
  const box = useRef<HTMLDivElement>(null);
  /** While it's being dragged. */
  const [dragged, setDragged] = useState<Pixel>();
  const { options, tool } = drawings;
  if (!options.bar || !options.favorites.length) return null;

  const drag = (press: Press) => {
    if (press.button !== 0) return;
    press.preventDefault();
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight, offsetParent } = box.current!;
    const room = { x: offsetParent!.clientWidth - offsetWidth, y: offsetParent!.clientHeight - offsetHeight };
    const inside = (at: number, most: number) => Math.max(Math.min(at, most), 0);
    let to: Pixel | undefined;
    const move = (e: MouseEvent) => {
      to = { x: inside(offsetLeft + e.clientX - press.clientX, room.x), y: inside(offsetTop + e.clientY - press.clientY, room.y) };
      setDragged(to);
    };
    const drop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", drop);
      if (to) drawings.set({ barAt: to });
      setDragged(undefined);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", drop);
  };

  const { x, y } = dragged ?? options.barAt ?? START;
  const width = 26 + 38 * options.favorites.length;
  return (
    <div
      ref={box}
      className="favorites-bar"
      role="toolbar"
      aria-label="Favorites"
      // Also inside the chart when that has become smaller.
      style={{ width, left: `max(0px, min(${x}px, 100% - ${width}px))`, top: `max(0px, min(${y}px, 100% - 38px))` }}
    >
      <div className="favorites-grip" title="Drag to move" onMouseDown={drag}>
        <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor">
          <path d="M0 0h2v2H0zM6 0h2v2H6zM0 6h2v2H0zM6 6h2v2H6zM0 12h2v2H0zM6 12h2v2H6z" />
        </svg>
      </div>
      {options.favorites.map((name) => {
        const it = toolOf(name)!;
        return (
          <button
            key={name}
            className="tool"
            title={nameOf(it)}
            aria-label={nameOf(it)}
            aria-pressed={tool === name}
            onClick={() => (tool === name ? drawings.pick() : (onTool(), drawings.pick(name)))}
          >
            <Icon path={it.icon} />
          </button>
        );
      })}
    </div>
  );
}
