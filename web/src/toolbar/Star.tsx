/** Makes something a favorite, or not any more. */
export const Star = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
  <button className="star" aria-pressed={on} title={on ? "Remove from favorites" : "Add to favorites"} onClick={onClick}>
    <svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" strokeLinejoin="round">
      <path d="M6 1l1.5 3.2 3.5.4-2.6 2.4.7 3.5L6 8.8l-3.1 1.7.7-3.5L1 4.6l3.5-.4z" />
    </svg>
  </button>
);
