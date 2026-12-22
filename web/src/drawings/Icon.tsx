export const Icon = ({ path }: { path: string }) => (
  <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
    <path d={path} />
  </svg>
);

export const LOCKED = "M8.5 12.5h11v9h-11zM10.5 12.5V10a3.5 3.5 0 0 1 7 0v2.5M14 16v2";
export const UNLOCKED = "M8.5 12.5h11v9h-11zM10.5 12.5V10a3.5 3.5 0 0 1 6.8-1.2M14 16v2";
export const TRASH = "M6 8.5h16M11 8.5v-3h6v3M8 8.5l1 14h10l1-14M12 12.5v6M16 12.5v6";
