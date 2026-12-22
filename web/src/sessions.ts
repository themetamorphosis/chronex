/** The three sessions of SPEC.md 4.5. Each starts at a time on its own city's clock, so summer time is right. */
export const SESSIONS = [
  { id: "asia", name: "Asia", city: "Tokyo", zone: "Asia/Tokyo", start: "09:00", color: "#8e24aa" },
  { id: "london", name: "London", city: "London", zone: "Europe/London", start: "08:00", color: "#2962ff" },
  { id: "new_york", name: "New York", city: "New York", zone: "America/New_York", start: "08:00", color: "#e65100" },
] as const;

export type SessionId = (typeof SESSIONS)[number]["id"];
export type Starts = Record<SessionId, string>;

export const STARTS = Object.fromEntries(SESSIONS.map((s) => [s.id, s.start])) as Starts;

export const isStart = (text: unknown): text is string => typeof text === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(text);

/** The user's own times where they are good ones, the usual ones elsewhere. */
export const startsOf = (saved: Partial<Starts> = {}) =>
  Object.fromEntries(SESSIONS.map(({ id, start }) => [id, isStart(saved[id]) ? saved[id] : start])) as Starts;
