import { useRef } from "react";
import { useDismiss } from "../toolbar/useDismiss";

interface Props {
  text: string;
  onYes: () => void;
  onClose: () => void;
}

/** Asked before going back takes trades away. */
export function Undo({ text, onYes, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, true, onClose);
  return (
    <div ref={box} className="go-to" role="alertdialog" aria-label="Undo trades">
      <h2>{text.includes("order action") ? "Undo trading actions?" : "Undo trades?"}</h2>
      <p>{text}</p>
      <button className="pick" autoFocus onClick={onYes}>
        Go back
      </button>
      <button className="pick" onClick={onClose}>
        Stay here
      </button>
    </div>
  );
}
