/** The source has nothing before this. */
const FIRST = "2003-05-04";
/** What can be fetched, and the megabytes a year takes: measured from May 2003 to December 2026. */
export const PAIRS = [
  { symbol: "EUR_USD", size: 6.8 },
  { symbol: "XAU_USD", size: 7.3 },
];
const YEAR = 365.25 * 86400;
/** The first day asked for can be a weekend or a holiday. */
const CLOSED = 7 * 86400;

export interface Amount {
  name: string;
  /** The first day, as the server wants it. */
  from: string;
  /** Megabytes on disk. */
  size: number;
  here: boolean;
}

/** The years to choose from. */
export const YEARS = [1, 3, 5, 10];
export const READY_YEARS = [1, 2, 5, 10];

/** What can be chosen for these pairs. `firsts` has the oldest minute of every symbol that is here. */
export function amounts(now: number, pairs: string[], firsts: Record<string, number>, choices = YEARS): Amount[] {
  const yearly = PAIRS.filter((p) => pairs.includes(p.symbol)).reduce((sum, p) => sum + p.size, 0);
  const first = Math.max(...pairs.map((symbol) => firsts[symbol] ?? Infinity));
  const choice = (name: string, from: string): Amount => {
    const start = Date.parse(`${from}T00:00Z`) / 1000;
    return { name, from, size: Math.round(((now - start) / YEAR) * yearly), here: first <= start + CLOSED };
  };
  const ago = (years: number) => {
    const day = new Date(now * 1000);
    day.setUTCFullYear(day.getUTCFullYear() - years);
    return day.toISOString().slice(0, 10);
  };
  return [...choices.map((years) => choice(years === 1 ? "1 year" : `${years} years`, ago(years))), choice("Everything since May 2003", FIRST)];
}

/** "About 2 h 10 min left". Only as exact as it can be known. */
export function timeLeft(seconds: number) {
  if (seconds < 10) return "A few seconds left";
  if (seconds < 57.5) return `About ${Math.round(seconds / 5) * 5} seconds left`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `About ${minutes} min left`;
  const about = Math.round(minutes / 5) * 5;
  return `About ${Math.floor(about / 60)} h${about % 60 ? ` ${about % 60} min` : ""} left`;
}
