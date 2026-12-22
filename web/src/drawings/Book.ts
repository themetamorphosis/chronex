import type { Drawing, Point } from "./model";

/** One drawing before and after. Without `before` it is new, without `after` it is gone. */
export interface Change {
  before?: Drawing;
  after?: Drawing;
}

export interface Server {
  load: () => Promise<Drawing[]>;
  save: (drawings: Drawing[]) => Promise<unknown>;
  remove: (ids: string[]) => Promise<unknown>;
}

const RETRY_MS = 2000;

/** The drawings of one symbol, with everything that can be undone, kept the same on the server. */
export class Book {
  private drawings = new Map<string, Drawing>();
  /** What the server has. */
  private saved = new Map<string, Drawing>();
  /** Sent, but without an answer so far. After a problem nobody knows what the server has, so these are sent again. */
  private unsure = new Set<string>();
  private done: Change[][] = [];
  private undone: Change[][] = [];
  private sorted?: Drawing[];
  private loaded = false;
  private busy = false;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly server: Server,
    private readonly changed: (problem?: string) => void,
  ) {
    void this.sync();
  }

  /** The front one last. */
  get list() {
    return (this.sorted ??= [...this.drawings.values()].sort((a, b) => a.order - b.order));
  }
  get = (id?: string) => (id === undefined ? undefined : this.drawings.get(id));
  get canUndo() {
    return this.done.length > 0;
  }
  get canRedo() {
    return this.undone.length > 0;
  }

  /** All of these together are one undo. */
  do(changes: Change[]) {
    if (!changes.length) return;
    this.done.push(changes);
    this.undone = [];
    this.apply(changes);
  }

  undo() {
    const changes = this.done.pop();
    if (!changes) return;
    this.undone.push(changes);
    this.apply(changes.map(({ before, after }) => ({ before: after, after: before })));
  }

  redo() {
    const changes = this.undone.pop();
    if (!changes) return;
    this.done.push(changes);
    this.apply(changes);
  }

  /** The exact minute of a point became known. That's no change of the user's, so there is nothing to undo. */
  refine(point: Point, time: number) {
    const exact = { ...point, time };
    const refined = new Map<Drawing, Drawing>();
    const change = <T extends Drawing | undefined>(drawing: T): T => {
      if (!drawing?.points.includes(point)) return drawing;
      let better = refined.get(drawing);
      if (!better) refined.set(drawing, (better = { ...drawing, points: drawing.points.map((p) => (p === point ? exact : p)) }));
      return better as T;
    };
    for (const list of [this.done, this.undone])
      list.forEach((changes, i) => (list[i] = changes.map(({ before, after }) => ({ before: change(before), after: change(after) }))));
    for (const [id, drawing] of this.drawings) this.drawings.set(id, change(drawing));
    this.touched();
  }

  private apply(changes: Change[]) {
    for (const { before, after } of changes) {
      if (after) this.drawings.set(after.id, after);
      else if (before) this.drawings.delete(before.id);
    }
    this.touched();
  }

  private touched() {
    this.sorted = undefined;
    this.changed();
    void this.sync();
  }

  /**
   * Sends what is different from what the server has. One request at a time, so an older state can never arrive
   * after a newer one, and after a problem nothing is lost.
   */
  private async sync() {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this.retry);
    try {
      if (!this.loaded) {
        for (const drawing of await this.server.load()) {
          this.drawings.set(drawing.id, drawing);
          this.saved.set(drawing.id, drawing);
        }
        this.loaded = true;
        this.sorted = undefined;
      }
      for (;;) {
        const other = this.list.filter(({ id }) => this.unsure.has(id) || this.saved.get(id) !== this.drawings.get(id));
        const gone = [...new Set([...this.saved.keys(), ...this.unsure])].filter((id) => !this.drawings.has(id));
        if (!other.length && !gone.length) break;
        if (other.length) {
          for (const { id } of other) this.unsure.add(id);
          await this.server.save(other);
          for (const drawing of other) (this.saved.set(drawing.id, drawing), this.unsure.delete(drawing.id));
        }
        if (gone.length) {
          for (const id of gone) this.unsure.add(id);
          await this.server.remove(gone);
          for (const id of gone) (this.saved.delete(id), this.unsure.delete(id));
        }
      }
      this.changed();
    } catch (e) {
      this.retry = setTimeout(() => void this.sync(), RETRY_MS);
      const what = this.loaded || this.drawings.size ? "saved" : "loaded";
      this.changed(`${(e as Error).message} Your drawings aren't ${what} yet.`);
    } finally {
      this.busy = false;
    }
  }
}
