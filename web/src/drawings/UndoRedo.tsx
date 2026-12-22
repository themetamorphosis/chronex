import { useDrawings, type Drawings } from "./Drawings";
import { Icon } from "./Icon";

/** In the top bar. */
export function UndoRedo({ drawings }: { drawings: Drawings }) {
  useDrawings(drawings);
  return (
    <div className="undo-redo">
      <button className="tool" title="Undo (Ctrl+Z)" disabled={!drawings.canUndo} onClick={drawings.undo}>
        <Icon path="M10.5 8L6.5 12l4 4M7 12h9.5a5 5 0 0 1 5 5v2.5" />
      </button>
      <button className="tool" title="Redo (Ctrl+Y)" disabled={!drawings.canRedo} onClick={drawings.redo}>
        <Icon path="M17.5 8l4 4-4 4M21 12h-9.5a5 5 0 0 0-5 5v2.5" />
      </button>
    </div>
  );
}
