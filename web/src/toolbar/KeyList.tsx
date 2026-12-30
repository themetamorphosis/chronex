import { useEffect, useRef, useState } from "react";
import { TOOLS } from "../drawings/tools";
import { useDismiss } from "./useDismiss";

/** "Shift+ArrowDown" as it is read. */
const read = (key: string) => key.replace("Arrow", "");

const GROUPS: [title: string, keys: [key: string, does: string][]][] = [
  [
    "Chart",
    [
      ["0–9, then Enter", "Change interval"],
      ["Alt+G", "Go to date"],
      ["Alt+R", "Reset chart view"],
      ["Ctrl + wheel", "Zoom at the mouse"],
      ["Shift + wheel", "Move sideways"],
      ["Alt+I", "Invert scale"],
      ["Alt+L", "Logarithmic scale"],
      ["Alt+P", "Percent scale"],
      ["Shift+F", "Full screen"],
      ["Ctrl+/", "This list"],
    ],
  ],
  [
    "Replay",
    [
      ["Shift+Down", "Play or pause"],
      ["Shift+Right", "Step forward"],
      ["Ctrl+Space", "Step forward or hold to play"],
      ["Shift+Left", "Step back"],
    ],
  ],
  [
    "Drawings",
    [
      ...TOOLS.flatMap(({ key, title }): [string, string][] => (key ? [[read(key), title]] : [])),
      ["Ctrl+Z", "Undo"],
      ["Ctrl+Y", "Redo"],
      ["Delete", "Remove selected drawings"],
      ["Arrow keys", "Move one bar or tick"],
      ["Shift + drag", "Move horizontally or vertically"],
      ["Shift + click twice", "Measure from empty space"],
      ["Ctrl + click", "Toggle drawing selection"],
      ["Ctrl + drag on chart", "Select an area"],
      ["Ctrl + drag drawing", "Duplicate selection"],
      ["Ctrl+G", "Group drawings"],
      ["Ctrl+Shift+G", "Ungroup drawings"],
      ["Ctrl + middle click", "Remove a Fibonacci level"],
      ["F2", "Edit selected label"],
      ["Hold Ctrl", "Magnet on or off"],
      ["Hold Shift", "Straight or at 45°"],
      ["Ctrl+Enter", "Finish typing a text"],
      ["Escape", "Cancel or close"],
    ],
  ],
];

/** Every key the app listens to, opened and closed with Ctrl+/. */
export function KeyList() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      // By the sign or by the key's place, because not every keyboard has "/" in the same spot.
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.repeat || (e.key !== "/" && e.code !== "Slash")) return;
      e.preventDefault();
      setOpen((open) => !open);
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  if (!open) return null;
  return (
    <div ref={box} className="key-list" role="dialog" aria-label="Keys">
      {GROUPS.map(([title, keys]) => (
        <section key={title}>
          <h2>{title}</h2>
          <dl>
            {keys.map(([key, does]) => (
              <div key={key}>
                <dt>{does}</dt>
                <dd>{key}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
