import { isStyle, type Style } from "./model";
import { toolOf } from "./tools";

/** What the left bar has switched on, and how new drawings look. */
export interface Options {
  magnet: boolean;
  /** `weak` snaps only when the mouse is close to a price. */
  strength: "weak" | "strong";
  /** Whether a tool stays chosen after drawing with it. */
  keep: boolean;
  lockAll: boolean;
  hideAll: boolean;
  /** Per tool, where the user saved one. */
  styles: Record<string, Style>;
}

/** What was remembered. Anything damaged or missing gets its standard value. */
export function optionsOf(saved: Partial<Options> | undefined): Options {
  return {
    magnet: saved?.magnet !== false,
    strength: saved?.strength === "strong" ? "strong" : "weak",
    keep: saved?.keep === true,
    lockAll: saved?.lockAll === true,
    hideAll: saved?.hideAll === true,
    styles: Object.fromEntries(Object.entries(saved?.styles ?? {}).filter(([tool, style]) => toolOf(tool) && isStyle(style))),
  };
}
