import { useDrawings, type Drawings } from "./Drawings";
import { Icon } from "../Icon";
import * as icons from "../icons";

/** In the top bar. */
export function UndoRedo({ drawings }: { drawings: Drawings }) {
  useDrawings(drawings);
  return (
    <div className="undo-redo">
      <button className="tool" title="Undo (Ctrl+Z)" disabled={!drawings.canUndo} onClick={drawings.undo}>
        <Icon path={icons.UNDO} />
      </button>
      <button className="tool" title="Redo (Ctrl+Y)" disabled={!drawings.canRedo} onClick={drawings.redo}>
        <Icon path={icons.REDO} />
      </button>
    </div>
  );
}
