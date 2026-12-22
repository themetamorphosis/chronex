import { useRef } from "react";
import type { Axis, AxisMode } from "../memory";
import { useDismiss } from "../toolbar/useDismiss";

interface Props {
  axis: Axis;
  /** Whether the prices fit the screen. Undefined while the menu is closed. */
  auto?: boolean;
  onToggle: () => void;
  onClose: () => void;
  onAxis: (part: Partial<Axis>) => void;
  onAuto: (auto: boolean) => void;
}

const MODES: [mode: AxisMode, title: string, keys?: string][] = [
  ["regular", "Regular"],
  ["percent", "Percent", "Alt + P"],
  ["logarithmic", "Logarithmic", "Alt + L"],
];

/** The button in the corner under the price axis, and its menu. A right click on the axis opens it too. */
export function PriceMenu({ axis, auto, onToggle, onClose, onAxis, onAuto }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const open = auto !== undefined;
  useDismiss(box, open, onClose);

  const item = (title: string, checked: boolean, role: "menuitemcheckbox" | "menuitemradio", choose: () => void, keys?: string) => (
    <button
      key={title}
      role={role}
      aria-checked={checked}
      onClick={() => {
        onClose();
        choose();
      }}
    >
      <svg className="check" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
        {checked && <path d="M3 9.5l4 4 8-9" />}
      </svg>
      {title}
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  return (
    <div ref={box} className="price-menu">
      <button className="corner" title="Price axis" aria-haspopup="menu" aria-expanded={open} onClick={onToggle}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinejoin="round">
          <path d="M5.2 2.5h7.6L16.5 9l-3.7 6.5H5.2L1.5 9z" />
          <circle cx="9" cy="9" r="2.5" />
        </svg>
      </button>
      {open && (
        <div className="menu" role="menu">
          {item("Auto (fits data to screen)", auto, "menuitemcheckbox", () => onAuto(!auto))}
          {item("Invert scale", axis.invert, "menuitemcheckbox", () => onAxis({ invert: !axis.invert }), "Alt + I")}
          <hr />
          {MODES.map(([mode, title, keys]) => item(title, axis.mode === mode, "menuitemradio", () => onAxis({ mode }), keys))}
        </div>
      )}
    </div>
  );
}
