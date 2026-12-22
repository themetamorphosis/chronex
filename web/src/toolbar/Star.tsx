import { STAR } from "../icons";

/** Makes something a favorite, or not any more. */
export const Star = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
  <button className="star" aria-pressed={on} title={on ? "Remove from favorites" : "Add to favorites"} onClick={onClick}>
    <svg width="12" height="12" viewBox="3 3 23 23" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d={STAR} />
    </svg>
  </button>
);
