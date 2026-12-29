import { isStyle, type Pixel, type Style } from "./model";
import { toolOf } from "./tools";

/** SPEC.md 1.4. */
export const FAVORITES = ["rectangle", "long-position", "horizontal-ray", "brush", "trend-line", "short-position"];

/** What the left bar has switched on, and how new drawings look. */
export interface Template { name: string; tool: string; style: Style }

export interface Options {
  templates: Template[];
  magnet: boolean;
  /** `weak` snaps only when the mouse is close to a price. */
  strength: "weak" | "strong";
  /** Whether a tool stays chosen after drawing with it. */
  keep: boolean;
  lockAll: boolean;
  hideAll: boolean;
  /** Per tool, where the user saved one. */
  styles: Record<string, Style>;
  /** The tools in the favorites bar, in this order. */
  favorites: string[];
  /** Whether that bar is shown. */
  bar: boolean;
  /** Where it was dragged to, in pixels from the chart's top left. */
  barAt?: Pixel;
}

/** What was remembered. Anything damaged or missing gets its standard value. */
export function optionsOf(saved: Partial<Options> | undefined): Options {
  const at = saved?.barAt;
  return {
    magnet: saved?.magnet !== false,
    strength: saved?.strength === "strong" ? "strong" : "weak",
    keep: saved?.keep === true,
    lockAll: saved?.lockAll === true,
    hideAll: saved?.hideAll === true,
    templates: Array.isArray(saved?.templates) ? saved.templates.filter((t) => typeof t?.name === "string" && toolOf(t.tool) && isStyle(t.style)) : [],
    styles: Object.fromEntries(Object.entries(saved?.styles ?? {}).filter(([tool, style]) => toolOf(tool) && isStyle(style))),
    favorites: Array.isArray(saved?.favorites) ? [...new Set(saved.favorites)].filter((name) => toolOf(name)) : FAVORITES,
    bar: saved?.bar !== false,
    barAt: at && at.x >= 0 && at.y >= 0 ? { x: at.x, y: at.y } : undefined,
  };
}
