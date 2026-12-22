import { useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import { useKeys } from "../toolbar/useKeys";
import { useDrawings, type Drawings } from "./Drawings";
import { Icon, LOCKED, TRASH, UNLOCKED } from "./Icon";
import { GROUPS, toolOf, TOOLS } from "./tools";

const CURSOR = "M14 4.5v7M14 16.5v7M4.5 14h7M16.5 14h7M14 14h.01";
const MAGNET = "M7.5 20.5V13a6.5 6.5 0 0 1 13 0v7.5h-4V13a2.5 2.5 0 0 0-5 0v7.5zM7.5 17h4M16.5 17h4";
const KEEP = "M13 20.5l-6.5 1.5L8 15.5l8.5-8.5a2 2 0 0 1 2.8 0l1.7 1.7a2 2 0 0 1 0 2.8l-1.2 1.2M15.5 18h7v5.5h-7zM17 18v-1.2a2 2 0 0 1 4 0V18";
const EYE = "M4.5 14S8 8 14 8s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM17 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0";
const HIDDEN = `${EYE}M6 22L22 6`;

const shortcut = (key: string) => key.replaceAll("+", " + ");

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
export function LeftBar({ drawings, onTool }: { drawings: Drawings; onTool: () => void }) {
  useDrawings(drawings);
  /** The last used tool of each group is the one on its button. */
  const [last, setLast] = useState<Record<string, string>>({});
  const { options, tool, list } = drawings;
  const pick = (name: string) => {
    onTool();
    const group = GROUPS.find((group) => group.tools.some((tool) => tool.name === name))!;
    setLast({ ...last, [group.title]: name });
    drawings.pick(name);
  };
  useKeys(Object.fromEntries(TOOLS.map(({ key, name }) => [key, () => pick(name)])));

  return (
    <>
      <div className="cursor">
        <Button title="Cursor" icon={CURSOR} on={!tool} onClick={() => drawings.pick()} />
      </div>
      {GROUPS.map(({ title, tools }) => {
        const shown = toolOf(last[title]) ?? tools[0];
        return (
          <Group
            key={title}
            title={title}
            arrow
            button={() => (
              <Button
                title={`${shown.title} (${shown.key})`}
                icon={shown.icon}
                on={tool === shown.name}
                onClick={() => (tool === shown.name ? drawings.pick() : pick(shown.name))}
              />
            )}
          >
            {(close) =>
              tools.map(({ name, title, key, icon }) => (
                <button key={name} role="menuitemradio" aria-checked={tool === name} className={tool === name ? "active" : ""} onClick={() => (close(), pick(name))}>
                  <Icon path={icon} />
                  {title}
                  <kbd>{shortcut(key)}</kbd>
                </button>
              ))
            }
          </Group>
        );
      })}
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
      <Button title="Hide all drawings" icon={options.hideAll ? HIDDEN : EYE} on={options.hideAll} onClick={() => drawings.set({ hideAll: !options.hideAll })} />
      <hr />
      <Group title="Remove drawings" button={(toggle) => <Button title="Remove drawings" icon={TRASH} disabled={!list.length} onClick={toggle} />}>
        {(close) => (
          <button role="menuitem" onClick={() => (close(), drawings.remove(list))}>
            {list.length === 1 ? "Remove 1 drawing" : `Remove ${list.length} drawings`}
          </button>
        )}
      </Group>
    </>
  );
}
