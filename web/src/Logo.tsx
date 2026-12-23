/** The nested C, as in docs/logo/nested-c.svg. */
const NESTED = "M51.3 16A22.6 22.6 0 1 0 51.3 48M43.8 23.5A12 12 0 1 0 43.8 40.5";

/** The app's icon, in the corner of the top bar. */
export const CornerLogo = () => (
  <svg className="corner-logo" role="img" aria-label="chronex" width="28" height="28" viewBox="1 1 62 62" fill="none" stroke="#f4f4f4" strokeWidth="5.5" strokeLinecap="round">
    <rect x="1" y="1" width="62" height="62" rx="14" fill="#222222" stroke="none" />
    <path d={NESTED} />
  </svg>
);

/** The same C in the bottom left corner of the chart. The mouse goes through it. */
export const ChartLogo = () => (
  <svg className="chart-logo" aria-hidden="true" width="32" height="32" viewBox="9.3 6 52 52" fill="none" stroke="currentColor" strokeWidth="5.5" strokeLinecap="round">
    <path d={NESTED} />
  </svg>
);

/** The logo: the name, fading like prices that aren't there yet. The same letters as docs/logo/chronex-name.svg, for any theme. */
export const NameLogo = () => (
  <svg className="name-logo" role="img" aria-label="chronex" width="182" height="44" viewBox="-6 -38 182 44" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.07-17.07A10 10 0 1 0 17.07-2.93M26-32V0M26-11A9 9 0 0 1 44-11V0M52-20V0M52-11A9 9 0 0 1 61-20H62M90-10A10 10 0 1 0 70-10A10 10 0 1 0 90-10" />
    <path opacity="0.66" d="M98-20V0M98-11A9 9 0 0 1 116-11V0" />
    <path opacity="0.4" d="M124-10H144A10 10 0 1 0 140.5-2.4" />
    <path opacity="0.2" d="M152-20L170 0M170-20L152 0" />
  </svg>
);
