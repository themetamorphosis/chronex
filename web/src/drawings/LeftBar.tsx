import { TREE } from "./DrawingManager";
import { Star } from "../toolbar/Star";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import { useKeys } from "../toolbar/useKeys";
import { useDrawings, type Cursor, type Drawings } from "./Drawings";
import { Icon } from "../Icon";
import { CURSOR, DRAWINGS_HIDDEN, DRAWINGS_SHOWN, KEEP, LOCKED, MAGNET, STAR, TRASH, UNLOCKED } from "../icons";
import type { Tool } from "./model";
import { GROUPS, toolOf, TOOLS } from "./tools";
import { measure, zoomIn } from "./tools/passing";

/** With its key, if it has one. */
export const nameOf = ({ title, key }: Tool) => (key ? `${title} (${key})` : title);
const shortcut = (key: string) => key.replaceAll("+", " + ");

const cursors: Record<Cursor, string> = {
  Cross: CURSOR,
  Dot: CURSOR + "M12 14.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  Arrow: "M6 4l16 12h-7l4 7-3 1.5-4-7L7 23z",
  Eraser: "M4 17 16 5a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3L14 23H9l-5-5zM10 11l9 8m-6 4h11",
};

interface ButtonProps {
  title: string;
  icon: string;
  /** Leave it out for a button that isn't on or off. */
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
}
const Button = ({ title, icon, on, disabled, onClick }: ButtonProps) => (
  <button className="draw-tool" title={title} aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick}>
    <span>
      <Icon path={icon} />
    </span>
  </button>
);

/** A button with a small arrow, or a button that only opens its menu. */
function Group({ title, arrow, button, children }: { title: string; arrow?: boolean; button?: (toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  const toggle = () => setOpen(!open);
  useDismiss(box, open, close);
  return (
    <div ref={box} className="draw-group">
      {button?.(toggle)}
      {arrow && (
        <button className="draw-arrow" title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          <svg width="6" height="10" viewBox="0 0 6 10" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M1.5 2l3 3-3 3" />
          </svg>
        </button>
      )}
      {open && (
        <div className="menu" role="menu" aria-label={title}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

/** `onTool` is called when a tool is chosen, before the chart listens to it. */
export function LeftBar({ drawings, onTool }: { drawings: Drawings; onTool: () => unknown }) {
  useDrawings(drawings);
  const { options, tool, list } = drawings;
  const pick = (name: string) => {
    onTool();
    drawings.pick(name);
  };
  useKeys(Object.fromEntries(TOOLS.flatMap(({ key, name }) => (key ? [[key, () => pick(name)]] : []))));

  return (
    <>
      <div className="cursor">
        <Group title="Cursor type" arrow button={(toggle) => (
          <Button title="Cursor" icon={cursors[drawings.cursor]} on={!tool} onClick={() => {
            if (!tool) return toggle();
            onTool();
            drawings.pick();
          }} />
        )}>
          {(close) => (Object.keys(cursors) as Cursor[]).map((name) => (
            <button key={name} role="menuitemradio" aria-checked={drawings.cursor === name} className={drawings.cursor === name ? "active" : ""}
              onClick={() => { close(); onTool(); drawings.setCursor(name); }}>
              <Icon path={cursors[name]} />{name}
            </button>
          ))}
        </Group>
      </div>
      {GROUPS.map(({ title, tools, parts }) => {
        const shown = toolOf(drawings.last[title] ?? "") ?? tools[0];
        return (
          <Group
            key={title}
            title={title}
            arrow
            button={() => (
              <Button
                title={nameOf(shown)}
                icon={shown.icon}
                on={tool === shown.name}
                onClick={() => (tool === shown.name ? drawings.pick() : pick(shown.name))}
              />
            )}
          >
            {(close) =>
              tools.map(({ name, title, key, icon }) => (
                <Fragment key={name}>
                  {parts[name] && <h3>{parts[name]}</h3>}
                  <div className="draw-choice">
                    <button role="menuitemradio" aria-checked={tool === name} className={tool === name ? "active" : ""} onClick={() => (close(), pick(name))}>
                      <Icon path={icon} />
                      {title}
                      <kbd>{key && shortcut(key)}</kbd>
                    </button>
                    <Star on={options.favorites.includes(name)} onClick={() => drawings.toggleFavorite(name)} />
                  </div>
                </Fragment>
              ))
            }
          </Group>
        );
      })}
      <hr />
      {[measure, zoomIn].map(({ name, title, icon }) => (
        <Button key={name} title={title} icon={icon} on={tool === name} onClick={() => (tool === name ? drawings.pick() : pick(name))} />
      ))}
      <hr />
      <Group
        title="Magnet strength"
        arrow
        button={() => <Button title="Magnet (hold Ctrl to switch)" icon={MAGNET} on={options.magnet} onClick={() => drawings.set({ magnet: !options.magnet })} />}
      >
        {(close) =>
          (["weak", "strong"] as const).map((strength) => {
            const active = options.magnet && options.strength === strength;
            return (
              <button
                key={strength}
                role="menuitemradio"
                aria-checked={active}
                className={active ? "active" : ""}
                onClick={() => (close(), drawings.set({ magnet: true, strength }))}
              >
                <Icon path={MAGNET} />
                {strength === "weak" ? "Weak magnet" : "Strong magnet"}
              </button>
            );
          })
        }
      </Group>
      <Button title="Keep drawing" icon={KEEP} on={options.keep} onClick={() => drawings.set({ keep: !options.keep })} />
      <Button title="Lock all drawings" icon={options.lockAll ? LOCKED : UNLOCKED} on={options.lockAll} onClick={() => drawings.set({ lockAll: !options.lockAll })} />
      <Button title="Object tree" icon={TREE} on={drawings.treeOpen} onClick={() => drawings.toggleTree()} />
      <Button title="Hide all drawings" icon={options.hideAll ? DRAWINGS_HIDDEN : DRAWINGS_SHOWN} on={options.hideAll} onClick={() => drawings.set({ hideAll: !options.hideAll })} />
      <hr />
      <Group title="Remove drawings" button={(toggle) => <Button title="Remove drawings" icon={TRASH} disabled={!list.length} onClick={toggle} />}>
        {(close) => (
          <button role="menuitem" onClick={() => (close(), drawings.remove(list))}>
            {list.length === 1 ? "Remove 1 drawing" : `Remove ${list.length} drawings`}
          </button>
        )}
      </Group>
      <div className="favorites-switch">
        <Button title="Favorites bar" icon={STAR} on={options.bar && options.favorites.length > 0} disabled={!options.favorites.length} onClick={() => drawings.set({ bar: !options.bar })} />
      </div>
    </>
  );
}
