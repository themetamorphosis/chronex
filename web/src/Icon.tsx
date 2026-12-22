interface Props {
  path: string;
  /** A part that is filled. */
  solid?: string;
  /** Without the empty edge, for a button of 24 pixels. Never made smaller, because then its lines would blur. */
  small?: boolean;
}

/** One of icons.ts. */
export const Icon = ({ path, solid, small }: Props) => (
  <svg
    className="icon"
    width={small ? 24 : 28}
    height={small ? 24 : 28}
    viewBox={small ? "2 2 24 24" : "0 0 28 28"}
    fill="none"
    stroke="currentColor"
    strokeLinejoin="round"
  >
    <path d={path} />
    {solid && <path d={solid} fill="currentColor" />}
  </svg>
);

/** The small arrow of something that opens. */
export const Chevron = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2">
    <path d="M4.5 6.5L8 10l3.5-3.5" />
  </svg>
);
