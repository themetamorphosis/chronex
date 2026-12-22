import { useSyncExternalStore } from "react";
import { deleteDrawings, getDrawings, saveDrawings } from "../api";
import { recall, remember } from "../memory";
import { Book, type Change } from "./Book";
import { type Drawing, type Point, type Style } from "./model";
import { optionsOf, type Options } from "./options";
import { groupOf, standardOf, toolOf } from "./tools";

/** Everything about drawings that is the same for the chart, the left bar and the top bar. */
export class Drawings {
  /** The one on the chart. */
  symbol?: string;
  tool?: string;
  selected?: string;
  /** A drawing that is being made or moved. Until that's done nothing is saved, and Escape forgets it. */
  draft?: Drawing;
  /** A measurement that is on the chart until the next click. It is in no list and never saved. */
  passed?: Drawing;
  /** Set by the chart. */
  onZoom?: (points: readonly Point[]) => void;
  /** Set by whoever holds the mouse: before undo and redo, it lets go of what it is dragging. */
  onTravel?: () => void;
  options: Options = optionsOf(recall().drawing);
  problem?: string;
  /** The last used tool of each group. */
  readonly last: Record<string, string> = {};

  private books = new Map<string, Book>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getVersion = () => this.version;
  private tell = () => {
    this.version++;
    for (const listener of this.listeners) listener();
  };

  private get book() {
    return this.symbol === undefined ? undefined : this.books.get(this.symbol);
  }

  show(symbol: string) {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.draft = this.selected = this.passed = undefined;
    if (!this.books.has(symbol)) {
      const server = {
        // One made by a newer version of the app stays on the server, untouched.
        load: async () => (await getDrawings(symbol)).filter((drawing) => toolOf(drawing.tool)),
        save: (list: Drawing[]) => saveDrawings(symbol, list),
        remove: (ids: string[]) => deleteDrawings(symbol, ids),
      };
      this.books.set(
        symbol,
        new Book(server, (problem) => {
          this.problem = problem;
          this.tell();
        }),
      );
    }
    this.tell();
  }

  get list(): readonly Drawing[] {
    return this.book?.list ?? [];
  }
  /** What is on the chart, the front one last. */
  get visible(): readonly Drawing[] {
    const { draft } = this;
    const passing = [this.passed, draft].filter((it) => it !== undefined && toolOf(it.tool)!.passing !== undefined) as Drawing[];
    if (this.options.hideAll) return passing;
    const list = this.passed ? [...this.list, this.passed] : this.list;
    if (!draft) return list;
    return this.book?.get(draft.id) ? list.map((drawing) => (drawing.id === draft.id ? draft : drawing)) : [...list, draft];
  }
  get current() {
    return this.options.hideAll ? undefined : this.book?.get(this.selected);
  }
  get canUndo() {
    return this.book?.canUndo ?? false;
  }
  get canRedo() {
    return this.book?.canRedo ?? false;
  }
  isLocked = (drawing: Drawing) => drawing.locked || this.options.lockAll;

  set(part: Partial<Options>) {
    this.options = { ...this.options, ...part };
    remember({ drawing: this.options });
    if (part.hideAll) this.tool = this.draft = this.selected = this.passed = undefined;
    this.tell();
  }

  /** A new one comes last. */
  toggleFavorite(tool: string) {
    const { favorites } = this.options;
    this.set({ favorites: favorites.includes(tool) ? favorites.filter((name) => name !== tool) : [...favorites, tool] });
  }

  /** Without a tool: back to the cursor. */
  pick(tool?: string) {
    if (tool === this.tool && !this.draft && !this.passed) return;
    this.tool = tool;
    this.draft = this.passed = undefined;
    if (tool) {
      const group = groupOf(tool);
      if (group) this.last[group.title] = tool;
      this.selected = undefined;
      // You want to see what you draw.
      if (this.options.hideAll && group) return this.set({ hideAll: false });
    }
    this.tell();
  }

  /** Takes a measurement off the chart. */
  forget() {
    if (!this.passed) return;
    this.passed = undefined;
    this.tell();
  }

  select(id?: string) {
    if (id === this.selected) return;
    this.selected = id;
    this.tell();
  }

  sketch(draft?: Drawing) {
    this.draft = draft;
    this.tell();
  }

  /** A new one in front of all others. */
  start(tool: string, points: Point[]): Drawing {
    return { id: crypto.randomUUID(), tool, points, style: { ...standardOf(tool), ...this.options.styles[tool] }, locked: false, order: this.front() };
  }
  private front = () => (this.list.at(-1)?.order ?? 0) + 1;

  /** The draft becomes real. */
  finish() {
    const { draft } = this;
    if (!draft) return;
    this.draft = undefined;
    const passing = toolOf(draft.tool)?.passing;
    if (passing) {
      this.tool = this.selected = undefined;
      if (passing === "zooms") this.onZoom?.(draft.points);
      else this.passed = draft;
      return this.tell();
    }
    const before = this.book?.get(draft.id);
    if (before?.points.every((p, i) => p.time === draft.points[i].time && p.price === draft.points[i].price)) return this.tell();
    if (!before) {
      // What is to be typed in is selected also while the tool is kept.
      if (this.options.keep) this.selected = toolOf(draft.tool)?.text ? draft.id : undefined;
      else [this.selected, this.tool] = [draft.id, undefined];
    }
    this.do([{ before, after: draft }]);
  }

  private do(changes: Change[]) {
    this.book?.do(changes);
  }

  change(id: string, part: Partial<Pick<Drawing, "points" | "locked">> & { style?: Partial<Style> }) {
    const before = this.book?.get(id);
    if (!before) return;
    this.do([{ before, after: { ...before, ...part, style: { ...before.style, ...part.style } } }]);
  }
  /** The same thing at other points, selected. */
  copy(id: string, points: Point[]) {
    const from = this.book?.get(id);
    if (!from) return;
    const after = { ...from, id: crypto.randomUUID(), points, locked: false, order: this.front() };
    this.selected = after.id;
    this.do([{ after }]);
  }
  bringToFront(id: string) {
    const before = this.book?.get(id);
    if (before && this.list.at(-1) !== before) this.do([{ before, after: { ...before, order: this.front() } }]);
  }
  saveAsDefault({ tool, style }: Drawing) {
    // The look of it, not what it says.
    const { text: _, ...look } = style;
    this.set({ styles: { ...this.options.styles, [tool]: look } });
  }
  remove(list: readonly Drawing[]) {
    this.draft = this.selected = undefined;
    this.do(list.map((before) => ({ before })));
  }

  undo = () => this.travel("undo");
  redo = () => this.travel("redo");
  private travel(way: "undo" | "redo") {
    // While something is being drawn or moved, that is what undo takes back.
    if (this.draft && way === "redo") return;
    this.onTravel?.();
    if (this.draft) return this.sketch();
    this.book?.[way]();
    if (!this.book?.get(this.selected)) this.selected = undefined;
    this.tell();
  }

  /** `symbol` is of the drawing: by now another one can be on the chart. */
  refine(symbol: string, point: Point, time: number) {
    if (time !== point.time) this.books.get(symbol)?.refine(point, time);
  }

  /** Escape: takes back one thing. */
  cancel() {
    if (this.tool) this.pick();
    else if (this.draft) this.sketch();
    else if (this.passed) this.forget();
    else this.select();
  }
}

/** Shows a part of the screen again whenever something about the drawings changes. */
export const useDrawings = (drawings: Drawings) => void useSyncExternalStore(drawings.subscribe, drawings.getVersion);
