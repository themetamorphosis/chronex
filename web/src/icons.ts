/**
 * Every icon of the app, drawn for a box of 28 x 28 pixels with lines of 1 pixel.
 * Straight lines lie on half pixels (6.5, not 6 or 7), so that they are sharp and not a gray blur over two pixels.
 */

/** A small open ring: a point of a drawing that can be dragged. */
const ring = (x: number, y: number, r = 2) => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0`;

// The left bar.
export const CURSOR = "M14.5 4v7M14.5 18v7M4 14.5h7M18 14.5h7";
export const MAGNET = "M6.5 22.5v-9a8 8 0 0 1 16 0v9h-5v-9a3 3 0 0 0-6 0v9zM6.5 18.5h5M17.5 18.5h5";
export const KEEP =
  "M4.5 19.5v-4L15.3 4.7a1.7 1.7 0 0 1 2.4 0l1.6 1.6a1.7 1.7 0 0 1 0 2.4L8.5 19.5zM13.5 6.5l4 4M17.5 18.5h6a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM18.5 18.5v-2a2 2 0 0 1 4 0M20.5 20.5v2";
const PADLOCK = "M7.5 12.5h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-14a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM14.5 16v3";
export const LOCKED = `${PADLOCK}M10.5 12.5v-4a4 4 0 0 1 8 0v4`;
export const UNLOCKED = `${PADLOCK}M10.5 12.5v-4a4 4 0 0 1 7.7-1.5`;
/** An eye with a small brush: it's about the drawings. */
export const DRAWINGS_SHOWN = `M4.5 11.5c2.1-3.9 5.1-6 9-6s6.9 2.1 9 6c-2.1 3.9-5.1 6-9 6s-6.9-2.1-9-6z${ring(13.5, 11.5, 3)}M15.5 24.5c1.7-.6 1.3-3.5 3.7-3.5a1.75 1.75 0 0 1 0 3.5zM25 18.5l-2.7 2.7`;
export const DRAWINGS_HIDDEN = `${DRAWINGS_SHOWN}M5.5 19.5l16-16`;
export const TRASH = "M5 7.5h19M11.5 7.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M7.5 7.5l1 14.1a1 1 0 0 0 1 .9h10a1 1 0 0 0 1-.9l1-14.1";
export const STAR = "M14.5 5l2.6 6.44 6.91.47-5.33 4.45 1.7 6.73-5.88-3.69-5.88 3.69 1.7-6.73-5.33-4.45 6.91-.47z";

// The drawing tools.
export const TREND_LINE = `${ring(5.5, 22.5)}${ring(22.5, 5.5)}M6.9 21.1L21.1 6.9`;
export const RAY = `${ring(5.5, 22.5)}${ring(13.5, 14.5)}M6.9 21.1l5.2-5.2M14.9 13.1L24 4`;
export const INFO_LINE = `${TREND_LINE}M21.5 18v6M21.5 15v1.5`;
export const EXTENDED_LINE = `${ring(9.5, 18.5)}${ring(18.5, 9.5)}M4 24l4.1-4.1M10.9 17.1l6.2-6.2M19.9 8.1L24 4`;
export const ARROW = `${ring(5.5, 22.5)}M6.9 21.1L22.5 5.5M14 5.5h8.5V14`;
export const HORIZONTAL_LINE = `${ring(14.5, 14.5)}M4 14.5h8.5M16.5 14.5H25`;
export const HORIZONTAL_RAY = `${ring(6.5, 14.5)}M8.5 14.5H25`;
export const VERTICAL_LINE = `${ring(14.5, 14.5)}M14.5 4v8.5M14.5 16.5V25`;
export const CROSS_LINE = `${HORIZONTAL_LINE}M14.5 4v8.5M14.5 16.5V25`;
export const CHANNEL = `${ring(5.5, 16.5)}${ring(16.5, 5.5)}${ring(17.5, 16.5)}M6.9 15.1l8.2-8.2M10 24l6.1-6.1M18.9 15.1L24 10`;
export const FIB_RETRACEMENT = `M4 5.5h21M4 11.5h16.5${ring(22.5, 11.5)}M4 17.5h21${ring(6.5, 23.5)}M8.5 23.5H25`;
export const FIB_EXTENSION = `M4 5.5h21M4 10.5h21${ring(5.5, 22.5)}${ring(12.5, 15.5)}${ring(17.5, 20.5)}M6.9 21.1l4.2-4.2M13.9 16.9l2.2 2.2M18.9 19.1l5.6-5.6`;
export const LONG = `${ring(6.5, 6.5)}M8.5 6.5H25M13.5 9v5.5h3.5M5 17.5h20${ring(6.5, 22.5)}M8.5 22.5H25`;
export const SHORT = `${ring(6.5, 6.5)}M8.5 6.5H25M5 11.5h20M17 15.7c0-.8-.9-1.2-2.25-1.2s-2.25.4-2.25 1.3c0 1.8 4.5.8 4.5 2.6 0 .9-.9 1.3-2.25 1.3s-2.25-.4-2.25-1.2${ring(6.5, 22.5)}M8.5 22.5H25`;
export const PRICE_RANGE = "M5 5.5h19M5 22.5h19M14.5 20V8.5M11 12l3.5-3.5L18 12";
export const DATE_RANGE = "M5.5 5v19M22.5 5v19M8 14.5h11.5M16 11l3.5 3.5L16 18";
export const BRUSH = "M4.5 22.5c2-1.3 2.4-3.6 3.3-5.6.9-2 2.4-3.4 4.7-3.4a4.5 4.5 0 0 1 0 9zM24.5 7l-4.2 4.8a2.4 2.4 0 0 1-4.1-.9 2.5 2.5 0 0 1 1.2-2.9";
export const HIGHLIGHTER = "M10.5 14.5l8-9.5 5 4.2-8 9.5zM10.5 14.5L8 18.5l1 2.3 2.5.7 4-2.8M4 24.5h20";
export const RECTANGLE = `${ring(5.5, 5.5)}${ring(22.5, 5.5)}${ring(5.5, 22.5)}${ring(22.5, 22.5)}M7.5 5.5h13M7.5 22.5h13M5.5 7.5v13M22.5 7.5v13`;
export const ELLIPSE = `${ring(14.5, 7.5)}${ring(14.5, 21.5)}${ring(5.5, 14.5)}${ring(23.5, 14.5)}M16.5 7.67A9 7 0 0 1 23.12 12.5M23.12 16.5A9 7 0 0 1 16.5 21.33M12.5 21.33A9 7 0 0 1 5.88 16.5M5.88 12.5A9 7 0 0 1 12.5 7.67`;
export const TRIANGLE = `${ring(6.5, 5.5)}${ring(6.5, 22.5)}${ring(21.5, 22.5)}M6.5 7.5v13M8.5 22.5h11M7.8 7l12.4 14`;
export const PATH = `${ring(10.5, 12.5)}${ring(16.5, 17.5)}M4 20.5l5.2-6.4M12 13.8l3 2.4M17.8 16l6.7-7.5M19 8.5h5.5V14`;
export const TEXT = "M6.5 9.5v-3h16v3M14.5 6.5v16M11.5 22.5h6";
export const NOTE = "M7.5 5.5h14a1 1 0 0 1 1 1v10l-6 6h-9a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM16.5 22.5v-6h6M10 10.5h9M10 14.5h4";
export const MEASURE = "M4.5 18.5l14-14 5 5-14 14zM7.5 15.5l2 2M10.5 12.5l3 3M13.5 9.5l2 2M16.5 6.5l3 3";
export const ZOOM_IN = `${ring(12.5, 12.5, 8)}M18.3 18.3L24 24M12.5 9v7M9 12.5h7`;

// What a selected drawing can change.
export const LEVELS = "M5 6.5h19M5 11.5h19M5 16.5h19M5 21.5h19";

// The top bar.
export const CANDLES = "M9.5 4v4.5M9.5 19.5V25M7.5 8.5h4v11h-4zM18.5 7v3.5M18.5 16.5V21M16.5 10.5h4v6h-4z";
export const INDICATORS = "M5 12l5.5-5.5 4.5 3.5 8.5-6M4.5 23.5h19M5.5 23.5v-4h4M9.5 23.5v-7h5M14.5 23.5v-7M14.5 18.5h4M18.5 23.5v-10h4v10";
export const REPLAY = "M13.5 8.5v12l-8-6zM22.5 8.5v12l-8-6z";
export const UNDO = "M11.5 7.5l-4 4 4 4M7.5 11.5h8a5 5 0 0 1 5 5V19";
export const REDO = "M17.5 7.5l4 4-4 4M21.5 11.5h-8a5 5 0 0 0-5 5V19";
export const SETTINGS = `M9.6 5.5h9.8a1 1 0 0 1 .9.5l4.6 8a1 1 0 0 1 0 1l-4.6 8a1 1 0 0 1-.9.5H9.6a1 1 0 0 1-.9-.5l-4.6-8a1 1 0 0 1 0-1l4.6-8a1 1 0 0 1 .9-.5z${ring(14.5, 14.5, 3)}`;
export const FULL_SCREEN = "M6.5 11V8.5a2 2 0 0 1 2-2H11M18 6.5h2.5a2 2 0 0 1 2 2V11M22.5 18v2.5a2 2 0 0 1-2 2H18M11 22.5H8.5a2 2 0 0 1-2-2V18";
export const CAMERA = `M6.5 8.5h3.2l1.5-2.5a1 1 0 0 1 .9-.5h4.8a1 1 0 0 1 .9.5l1.5 2.5h3.2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2z${ring(14.5, 15.5, 4)}`;

// The right and the bottom bar.
export const WATCHLIST = "M8.5 5.5h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2zM10 10.5h9M10 14.5h9M10 18.5h9";
export const SESSIONS = "M4.5 21.5v-14a1 1 0 0 1 1-1H11l2.5 3h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-18a1 1 0 0 1-1-1zM12.5 13v6l4.5-3z";
export const PRICE_DATA = "M14.5 5.5v11M10 12l4.5 4.5L19 12M6.5 17.5v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4";
export const GO_TO_DATE = "M11 22.5H6.5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V13M5.5 11.5h17M9.5 5v5M18.5 5v5M13 18.5h11.5M21 15l3.5 3.5L21 22";

// The replay bar.
export const SELECT_BAR = "M14.5 4v21M18 9.5h5.5v10H18M11 9.5H5.5v10H11";
export const PLAY = "M9.5 7.5v14l11-7z";
export const PAUSE = "M9.5 7.5h3v14h-3zM16.5 7.5h3v14h-3z";
export const STEP_BACK = "M20.5 7.5v14l-10-7zM7.5 7v15";
export const STEP_FORWARD = "M8.5 7.5v14l10-7zM21.5 7v15";
export const JUMP = "M5.5 20.5a9 9 0 0 1 16.5-7M22.5 7v6.5H16";
export const TO_END = "M5.5 7.5v14l8-7zM13.5 7.5v14l8-7zM23.5 7v15";

// Anywhere.
export const CLOSE = "M8.5 8.5l12 12M20.5 8.5l-12 12";
const EYE = `M3.5 14.5c2.5-4.7 6.1-7 11-7s8.5 2.3 11 7c-2.5 4.7-6.1 7-11 7s-8.5-2.3-11-7z${ring(14.5, 14.5, 3)}`;
export const SHOWN = EYE;
export const HIDDEN = `${EYE}M6 23L23 6`;

// The menu of the chart.
export const RESET = "M7.5 5v5.5H13M7.5 10.5a8 8 0 1 1-1 4";
export const SELL = "M9.5 10.5l5 3.5 5-3.5M9.5 15.5l5 3.5 5-3.5";
export const BUY = "M9.5 13.5l5-3.5 5 3.5M9.5 18.5l5-3.5 5 3.5";
