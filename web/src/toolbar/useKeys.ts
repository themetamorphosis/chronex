import { useEffect, useRef } from "react";

export const isTyping = (e: KeyboardEvent) =>
  e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable]") !== null;

/** Shortcuts, named like "Alt+I", "Shift+F" or "Shift+ArrowDown". */
export function useKeys(actions: Record<string, () => void>) {
  const latest = useRef(actions);
  useEffect(() => void (latest.current = actions));
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.repeat || isTyping(e) || document.querySelector("dialog[open]")) return;
      // By the key's place, because Alt can turn a letter into another sign.
      const name = `${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.code.replace("Key", "")}`;
      const action = Object.hasOwn(latest.current, name) && latest.current[name];
      if (!action) return;
      e.preventDefault();
      action();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
}
