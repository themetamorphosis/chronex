import { useRef } from "react";
import { crosshairTime } from "../format";
import { useDismiss } from "../toolbar/useDismiss";
import { shifted } from "../zones";
import type { Replay } from "./useReplay";

/** In the top bar. With an earlier session of this symbol it asks whether to go on with that one. */
export function ReplayButton({ replay, zone }: { replay: Replay; zone: string }) {
  const box = useRef<HTMLDivElement>(null);
  const { offer } = replay;
  useDismiss(box, offer !== undefined, replay.closeOffer);
  return (
    <div ref={box} className="replay-button">
      <button title="Replay" aria-pressed={replay.open} aria-haspopup="menu" aria-expanded={offer !== undefined} onClick={() => void replay.toggle()}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M13 8.5v11L6 14zM22 8.5v11L15 14z" />
        </svg>
        Replay
      </button>
      {offer && (
        <div className="menu" role="menu">
          <button role="menuitem" onClick={replay.continueOffer}>
            Continue<kbd>{crosshairTime(shifted(offer.now, zone))}</kbd>
          </button>
          <button role="menuitem" onClick={replay.choose}>
            Start new
          </button>
        </div>
      )}
    </div>
  );
}
