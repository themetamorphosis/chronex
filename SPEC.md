# Specification

Facts marked **(measured)** come from TradingView's own page or the user's screenshot. Facts marked **(our choice)** aren't documented by
TradingView, so they were decided here. Change them only if the user says so.

---

## 1. The look

Pictures in `docs/reference/`: `1-my-setup.png` is the target. The others show TradingView's default themes and menus.

> The setup screenshot was captured about 17% darker than the real screen: TradingView's white shows there as `#d4d4d4`.
> The colors below are already corrected. **Don't pick colors from the picture.** Use it for layout and proportions.

### 1.1 Default theme: "My setup" (measured, then corrected)

| Part | Color |
|---|---|
| Chart, price axis and time axis background | `#f4f4f4` |
| Top bar, left bar, right bar, bottom bar, menus | `#ffffff` |
| 4px gaps between areas, active button, symbol button | `#ebebeb` |
| Selected tool such as the magnet | background `#222222`, white icon |
| Text and icons | `#000000` in bars, `#0f0f0f` on axes, `#636363` for legend values |
| **Rising candle** | body same as background (`#f4f4f4`, looks hollow), border `#787878`, wick `#5f5f5f` |
| **Falling candle** | body and border `#414141`, wick `#555555` |
| Crosshair | `#9c9c9c`, 1px, dashed. Its labels: black background, white text |
| Drawn lines by default | `#464646`, 1px. Red accent `#e6474e`. Box fill `#e0e8f4` |
| Sell button | red border and text `#f23645`. Buy button: blue `#2962ff` |
| Grid | **none** |
| Volume | **off** |
| Price line across the chart | **none**. Last price is plain text on the axis: symbol name to its left, countdown below |

### 1.2 Other two themes (measured)

| | Light | Dark |
|---|---|---|
| Chart and bars | `#ffffff` | `#000000` |
| Gaps | `#ebebeb` | `#222222` |
| Text | `#000000` | bars and axes `#b8b8b8`, legend `#dbdbdb` |
| Grid, 1px dotted | `#d3d3d3` | `#303030` |
| Up / down candle (body, border, wick) | `#089981` / `#f23645` | same |
| Volume up / down | `#92d2cc` / `#f7a9a7` | `#13534d` / `#782a28` |
| Crosshair | `#9c9c9c` dashed | `#9c9c9c` dashed, labels `#303030` |

Every chart color can be changed in Settings and is remembered.

### 1.3 Sizes in pixels (measured)

- Top bar 38 high. Left bar 52 wide. Right icon strip 44 to 52 wide. Bottom bar 38 high. Time axis 28 high. Gaps 4.
- Buttons in the left bar 52 x 38. Buttons in the top bar 38 high. Icons in a box of 28 with
  sharp 1px lines on half pixels and small open rings at the points (the user's choice, `web/src/icons.ts`). Never scaled.
- Symbol button 128 x 28, corner radius 14. Sell and Buy buttons 74 x 34, corner radius 6.
- Right panel when open: about 298 wide plus the icon strip. **It is closed by default**, as in the user's setup.
- Font: `-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif`. 14px in bars and menus, 12px on axes, 16px for the legend title.
- Menus have rounded corners of 10 and rounded rows, floating bars corners of 8.
- No shadows except on menus and floating bars. No cards, no large padding, no colored panels.

### 1.4 What goes where

**Top bar, left to right:** the icon (28 x 28) in the corner above the left bar | symbol button | favorite intervals **1m 3m 5m 15m 1h 4h D W** and a down arrow for all intervals | chart type |
Indicators | Replay | undo, redo | (far right) settings, full screen, save image.

**Left bar, top to bottom:** cursor; trend lines; Fibonacci; positions and measuring; brush and shapes; text | measure, zoom in |
magnet, keep drawing, lock all, hide all | delete. A small arrow on a tool opens its group.

**Chart, top left:** `Euro / U.S. Dollar · 4h` then `O H L C` and change. Below it Sell, spread, Buy (only while replaying). Below that, one line per indicator.

**Logos (the user's choice):** the logo is the fading name, `docs/logo/chronex-name.svg`. It is in the README, in the window that asks for
prices at the first start, and in the bottom left corner of the chart, 124 x 30, where it never catches the mouse. The icon is the nested C:
in the corner of the top bar, on the desktop and in the browser tab (`chronex.svg` and its copy `web/public/icon.svg`).

**Floating favorites bar:** draggable, with six tools in this order: **rectangle, long position, horizontal ray, brush, trend line, short position.**
The star button at the bottom of the left bar shows or hides it.

**Right click on the chart:** reset chart view (`Alt+R`) | copy price | while replaying the orders that fit this price; replay from here |
remove indicators | settings. Only what the app can do: no alerts, table view, object tree or templates.

**Bottom bar:** 1D 5D 1M 3M 6M YTD 1Y 5Y All, go to date; on the right the clock and timezone. **Default timezone is UTC+6.**

---

## 2. How it's built

| Part | Choice | Why |
|---|---|---|
| Backend | One Rust program with `axum`, listening on 127.0.0.1 only | Starts with one command |
| Prices | Compressed files in `data/history/`, held in memory | About 40 bytes a minute, so both symbols from 2003 are about 700 MB. No database server |
| Drawings, sessions, settings | SQLite file `data/app.db` (`rusqlite`, bundled) | One file to back up |
| Frontend | React, TypeScript, Vite | |
| Chart | `lightweight-charts` 5.4, by TradingView, Apache-2.0 | Draws candles and axes the same way. Keep its small logo, the license asks for attribution |

```
chronex/
  crates/core/      candles: reading files, building timeframes. No network, no web.
  crates/sim/       replay clock, orders, fills, statistics. Pure functions, no files, no web.
  crates/server/    web server, SQLite, history download
  web/src/          chart/  toolbar/  replay/  trading/  drawings/  settings/
  data/             prices and saved work (not in git)
  docs/             reference pictures, golden.json
```

The rule behind this layout: **the server decides, the browser only draws.** Replay time, fills and balances live in Rust, where they can be tested.

---

### 2.1 Ready-made downloads (our choice)

- One file with the page inside, so it works from any folder. `chronex` without a command starts the app and opens it. Closing its window stops it.
- It opens in a window of its own, without tabs and address bar, in the first of Brave, Chrome, Chromium and Edge that is installed (the user's choice). Without any of them it is a tab in the usual browser.
- Prices and saved work are kept away from the program, so that a newer version finds them: `%LOCALAPPDATA%\chronex` on Windows, `~/.local/share/chronex` on Linux, `~/Library/Application Support/chronex` on a Mac.
- Port 8080. If another program has it, the next free one up to 8089. If chronex already runs there, it is only opened.
- It downloads no prices by itself (the user's choice). New days come only from the window **Price data** (3.4) or the `download` command.
- On Linux `chronex install` copies the program next to its data and puts an icon on the desktop and in the app menu, because most Linux desktops don't start a program with a double click.
- The Mac program is for Apple silicon (M1 and newer) only, not for Intel Macs (the user's choice). It isn't signed by Apple, so it is installed from Terminal: macOS blocks
  unsigned programs that a browser downloaded. There `chronex install` copies the program next to its data and makes `~/Applications/chronex.app`, with a link to it on the desktop, named just `chronex` (the user's choice). It starts chronex in a Terminal window.
- **Uninstall chronex**, at the bottom of Settings, and in the first window while there are no prices, opens a box of its own that says what goes. Its button **Uninstall** deletes the folder above, the icons, the program itself and what the
  browser remembers, and ends the app. It says what it couldn't delete. It is only there when the ready-made program uses its own folder: never with
  `--data`, `serve` or the app built from the code. An icon that starts another copy stays.
- A tag like `v0.1.0`, the same as in `crates/server/Cargo.toml`, makes GitHub build all three, test them with a real browser and publish them. If anything fails, nothing is published.

---

## 3. Prices and timeframes

### 3.1 Files that already exist

`data/history/EUR_USD_M1.csv.gz` and `XAU_USD_M1.csv.gz`, header `time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume`.
`time` is the start of the minute in unix seconds, UTC, strictly increasing. Closed minutes are simply missing.

| | From | To | Minutes |
|---|---|---|---|
| EUR_USD | 2024-01-01 | **2025-11-30 (the last year is missing)** | 713,141 |
| XAU_USD | 2024-01-01 | 2026-12-20 | 1,053,986 |

EUR/USD has 5 decimals, pip 0.0001. XAU/USD has 3 decimals, pip 0.01.

### 3.2 Rules

- Chart price = (bid + ask) / 2 for each of open, high, low and close of the minute. TradingView's OANDA charts show the middle price too.
- **The trading day starts at 17:00 New York**, summer and winter. Gold also closes from 17:00 to 18:00.
- Intraday candles are counted from that 17:00. So 4h candles start at 17:00, 21:00, 01:00, 05:00, 09:00 and 13:00 New York.
- A daily candle is named after the day it ends: the one starting Sunday 17:00 is **Monday**. A week starts Sunday 17:00 and is shown on Monday's date.
- Month candles use the names of the days: all days called 1 to 31 March make March.
- Timeframes: 1m 2m 3m 5m 10m 15m 30m 45m, 1h 2h 3h 4h, D, W, 1M 3M 6M 12M, plus any typed number of minutes up to 1440.
  No seconds or ticks, because the data is one-minute.
- `docs/golden.json` has 44 candles worked out by a separate program (`docs/make_golden.py`). Every one must match exactly, to 6 decimals for EUR/USD and 4 for gold.

### 3.3 Downloading more (Dukascopy, free, no account)

The history is wanted from May 2003, as far as the source goes: `download --from`. The table in 3.1 is what the project started with.

`https://datafeed.dukascopy.com/datafeed/{EURUSD|XAUUSD}/{year}/{month}/{day}/{BID|ASK}_candles_min_1.bi5`

- **Month counts from 00**: January is `00`. Day is `01` to `31`. Always two digits.
- The file is LZMA. Each record is 24 bytes, big-endian: seconds since midnight UTC (u32), **open, close, low, high** (u32, in that order), volume (f32).
- Divide prices by 100,000 for EUR/USD and by 1,000 for gold. Stored volume = (bid volume + ask volume) x 1000, rounded.
- 404 or an empty file means no trading that day. Skip minutes with zero volume on both sides, and minutes when the market is closed.
- The source refuses (429) a heavy downloader. For long runs use `--pause`: one request at a time, and refusals are waited out.
- At most 6 requests at once. Connections do get dropped: retry with growing waits, save finished days as you go, and continue where it stopped.
- **Report failure as failure.** A download that stops early must not end with a success message.
- An old day without prices (a holiday) is noted in `history/{symbol}.empty-days` and not asked for again, unless `--from` or Fetch asks from a day on.
- The newest days come first. If only gaps of 3 trading days or fewer are left among the old days, the newest are saved even when an old one fails.

### 3.4 Getting prices inside the app (our choice)

Nobody should need a command for prices. The button **Price data** in the right bar opens a window; without any prices it is open by itself in the middle.

- Choices: 1, 3, 5 or 10 years, or everything since May 2003. Each tells how much room it takes, or that it is already here. Prices are always fetched up to yesterday.
- The window first asks where from, and a new copy begins without a choice: **Dukascopy**, with the choices here, or the **Ready-made file**. That is EURUSD
  from this project's GitHub release `eurusd-ready`, with 1, 2, 5 or 10 years or everything. There is one file for every year and a list of them, so
  **Download** gets only the years that are missing here. It never asks Dukascopy for anything. The user uploads new days by hand every week or two with
  `upload.sh`, and **Download** then gets only the newest file. Prices that are here but not in the files stay, and there is never a gap between old and new.
  A dropped line goes on from the last byte. After Stop or a failure nothing of it is kept.
- Pairs: EURUSD, XAUUSD or both, at least one. Sizes and "already here" are for the chosen ones. The app works with one pair alone.
- **Fetch** shows one bar for all chosen pairs that never goes back and moves smoothly, the percentage and about how long it still takes. The time is worked
  out from the last minute of this download. While it isn't known, the window says so and shows no guess.
- The app stays usable meanwhile. The button in the right bar shows how far it is. Afterwards the new prices are there without a restart, and an open replay goes on.
- **Stop** puts the finished days on the chart. It fetches from the newest day back, so that there is no gap in them. A lost connection or closing the app
  keeps the finished days too, but they are on the chart only after the next Fetch. That goes on from there.
- When the source refuses (429 or 503), it waits, goes on by itself and asks more slowly from then on.
- It only ever adds prices. A smaller choice removes nothing.

---

## 4. Replay

### 4.1 The one rule

`now` is the end of the last minute the user may see. **A minute is visible only if `time + 60 <= now`.**
The server applies this, so later prices never reach the browser: not in candles, axis, legend, watchlist, indicators, error messages or logs.

### 4.2 Unfinished candles

On a 4h chart at 13:47, the last candle is built from only the minutes that have ended by 13:47, so it grows as you step. Closed candles never change.
The `partial` list in `golden.json` tests this. (Our choice: neither TradingView's nor FX Replay's help says how they do it.)

### 4.3 Moving

- **Step forward** by step size S: take the first minute at or after `now`, find its S-candle, and set `now` to the end of the **last existing minute** in that candle.
  Weekends and holidays are skipped by themselves.
- **Step back:** take the S-candle containing the last visible minute, and set `now` to the end of the last minute before that candle starts.
- **Step size** is "Auto" (same as the chart) by default, or any smaller timeframe: watch 1h while stepping 5m. TradingView calls it the replay interval.
- **Changing the chart's timeframe never changes `now`.** The last price must stay the same on every timeframe.

### 4.4 Starting and controls

From TradingView: the Replay button turns on selection. A blue vertical line with scissors follows the mouse and everything to its right fades. Click to start there.
The start menu has **Select bar, Select date, First available day, Random bar**. Replay bar at the bottom of the chart, left to right:
start menu | play/pause | step forward | speed | step size | jump menu | back to the end of the data | close.
Added from FX Replay: **step back**, between play and step forward.

- Speeds in updates per second: 10, 7, 5, 3, 1, 0.5, 0.3, 0.2, 0.1. (Our choice: TradingView's help doesn't list its speeds.)
- Keys: `Shift+Down` play/pause, `Shift+Right` step forward (both TradingView's), `Shift+Left` step back.
- Closing keeps the session. Opening Replay again offers "Continue" or "Start new", as TradingView does.

### 4.5 Jump menu (from FX Replay), forward only

Next session: Asia, London or New York; next day; next week; to a date; **to a price**, with a limit on how far to look.
Right-click a candle: **Replay from here**. Trades are still checked minute by minute during a jump, so a stop inside it is hit.
If an order fills or a position closes, the jump **stops there** and says why.

Default start times (our choice, editable): Asia 09:00 Tokyo, London 08:00 London, New York 08:00 New York. Each in its own city's clock, so summer time is right.

### 4.6 Going back undoes trades

A session is a list of the user's actions, each with its time. Moving `now` back removes actions after the new time and works out the state again.
If that would undo a trade, ask first and say how many.

---

## 5. Trading while replaying

### 5.1 Fill rules

Each has a test, for long and short.

1. Buys fill at the **ask**, sells at the **bid**. A long closes at the bid, a short at the ask.
2. Fills are checked on **one-minute bid and ask candles**, whatever is on screen, in time order.
3. A market order fills at the closing bid or ask of the last visible minute, plus slippage against the user.
4. A limit, stop, stop loss or target can fill only on minutes that start at or after the order was placed or changed.
5. A limit or target fills at its price, or at the minute's open if that is better.
6. A stop or stop loss fills at its price, or at the minute's open if that is **worse** (a gap), plus slippage.
7. Stop loss and target touched in the same minute: **the stop loss counts**. The trade is marked "unclear".
8. A pending order that fills in a minute that also touches its stop loss: closed at the stop loss, marked "unclear".
   If the other side is already past the stop loss when the order fills, it closes at that price.
   The target can't be hit in the minute the order filled.
9. Money is USD: price difference x units. 1 lot is 100,000 euros or 100 ounces of gold.
10. Commission is per lot for the whole trade: half on entry, half on exit. With 7, a trade of 1 lot costs $7. Swap is not counted; the results page says so.

### 5.2 Order window

Market, limit, stop. Size as **lots, units, or risk in % or $**. With risk, units = money at risk / distance from entry to stop loss, rounded **down** to
0.01 lot, and the window shows the real risk. Stop loss and target as price, pips or R. Also: partial close, move to break-even, reverse, close all.
Every order becomes its own trade: a sell while long opens a short next to it, it doesn't close the long.
Default account: $10,000, no commission, no slippage. Balance, commission and slippage are set when a session starts.
Slippage is in pips: 0.0001 on EUR/USD, 0.01 on XAU/USD.

### 5.3 On the chart

A line each for entry, stop loss, target and pending orders, with $, pips and R. Drag to change, x to close or cancel. Small arrows mark entries and exits.
The long and short position drawings have a "Place order" button that copies their three prices into the order window.

### 5.4 Results

Net profit, return %, trades, win rate, profit factor, average R, expectancy, largest win and loss, longest winning and losing run, maximum drawdown in $ and %,
average time in trade. Split by long/short, weekday, hour, session and tag. Equity curve. Trade list with note and tags. CSV export.
The equity curve and the drawdown count open trades too, at the closing bid or ask of every minute. The other numbers count closed trades only.
Show a dash when a number can't be worked out, never `NaN` or `Infinity`.

### 5.5 The report (our choice, approved by the user as a mockup on 25 December 2026)

A page over the whole window, opened by **Report** in the Results tab once a trade is closed. It pauses the replay; `Chart` and the browser's Back lead back.
It is made to be looked at and sent, so it is larger and freer than the bars of section 1, but in the same three themes and with the round pen of the name.

- **Top**, dark in every theme: name and symbol, the net profit in large round numerals whose cents fade like the end of the name, return %, one sentence, and
  six facts with a small bar each: win rate, profit factor, maximum drawdown, average trade in R, best trade, longest runs. Never more, and no price chart there.
- **Below**: a brick for each trade stacked by R, how far the account was below its best, weekday by hour, a calendar (whole months from ten months on), long and
  short, session, tag, and one trade at a time on its candles with entry, stop loss, target and note, beside the list of all trades.
- My setup: won is hollow, lost is solid `#e6474e`, and squares that won go up to `#222222`. Light and Dark: `#089981` and `#f23645`.
- A click on a side, session, tag, weekday, hour, square or month counts only those trades everywhere. A panel keeps its own kind whole. Again, or `Esc`, lets go.
  Drawdown needs all trades, so it is a dash then. The browser counts the chosen trades by the server's rules; a test compares the two.
- The numbers run up once and each part draws itself once when it is reached. Not when the computer is set to less movement, and not on paper.
- Best and worst of a trade: the best and worst price it could have closed at from the minute after its entry, less the commission. Of the minute of a stop loss or
  target only the exit counts, because nobody knows what else came first.
- **Save**: PDF (the browser's print window), one HTML file that works without chronex and asks nothing of the internet, or the CSV. **Share**: a picture of
  1200 x 675, twice as sharp, to copy or download. It shows no money unless asked. Nothing is ever uploaded, and there is no link, because the app only answers on this computer.
- Candles come from the session, so 4.1 holds for the page and for the saved file.

---

## 6. Drawings

- Every point is stored as **real time and price**, never pixels or candle numbers, and belongs to the symbol. A drawing shows on every timeframe.
- A point can sit between candles, on a weekend, or to the right of the last candle, and must stay correct after a timeframe or timezone change.
- **During replay** drawings stay visible and new ones are kept. A point to the right of `now` is allowed, but must not reveal where future candles are.
- Handles: none before the first click of a new drawing, then only on the points that are already placed, and all of them when it is finished or selected.
  Pressing the button beside all drawings deselects at once, also when it then moves the chart.
- Click to select, drag the body to move, drag a handle to change. `Shift` holds 45 degrees. `Ctrl` turns the magnet on or off for a moment. `Esc` cancels.
- Magnet: weak (only when close) and strong, snapping to open, high, low, close. **On by default.**
- Selected drawing shows a floating bar: color, thickness, line style, settings, lock, delete. Right-click: copy, bring to front, save as default.
- Undo and redo everything (`Ctrl+Z`, `Ctrl+Y`). One drag is one undo.
- Keys, same as TradingView: `Alt+T` trend line, `Alt+H` horizontal line, `Alt+J` horizontal ray, `Alt+V` vertical line, `Alt+C` cross line,
  `Alt+F` Fibonacci, `Alt+Shift+R` rectangle, `Delete` removes.

### 6.1 Indicators and timings

- Worked out in Rust from the chart's own candles, as TradingView does, also when those are Heikin Ashi. The timings always use real prices. RSI and ATR use Wilder's average. EMA begins at the plain average.
- VWAP and the previous day follow the trading day of 3.2, which begins at 17:00 New York.
- FX SPEEDRUNNER - TIMINGS (from the user's screenshots of 22 December 2026), each on its city's own clock: Asian range 08:00 to 14:00 Tokyo;
  lines at 07:00 and 08:00 London and at 07:00 and 08:00 New York; New York reversal 08:30 to 09:45; London close 15:00 to 17:00 London.
- **The user's TradingView settings say 06:00 and 07:00 for the lines, but its chart draws them an hour later. The user chose what the chart shows.**
  Seen in winter only; that it's the same in summer is assumed.
- A box goes from the middle of its first candle to the middle of its last, and from the highest to the lowest price in those hours. It lies behind the candles.
- LIT - Timings isn't built: it was hidden in the screenshots.

---

## 7. Server calls

| Call | Does |
|---|---|
| `GET /api/symbols` | Name, decimals, pip, first and last minute |
| `GET/POST/DELETE /api/history` | How far the download is: `running`, `stage`, `share`, `left` in seconds, `waiting`, `result`, `problem`, `updates`. `POST {from:"2021-12-23", symbols:["EUR_USD"]}` starts it, for all symbols without `symbols`, `POST {ready:true, from:"2021-12-23"}` gets the ready-made EURUSD files. `ready` tells whether that is the one. `DELETE` stops it |
| `GET/POST /api/uninstall` | `folder` is what would be deleted, null where that isn't offered. `POST {everything:true}` deletes it all, answers with what is `left` and ends the app |
| `GET /api/candles?symbol&tf&before&after&limit` | Candles oldest first, `[time,o,h,l,c,volume]`, plus `more_before`, `more_after`. At most 5000 |
| `POST /api/sessions` | Name, symbol, start time, balance, commission, slippage |
| `GET /api/sessions`, `GET/DELETE /api/sessions/{id}` | List, open, delete |
| `GET /api/sessions/{id}/candles?tf&before&limit&symbol` | Same as candles, cut off at `now`. `symbol` is for the watchlist; without it, the session's own. Also returns `now` |
| `POST /api/sessions/{id}/move` | `{step:"5m"}`, `{back:"5m"}`, `{to:time}`, `{price, limit}` or `{session:"london"}`. Returns `now`, `revision`, changed candles, account, what filled |
| `GET /api/sessions/{id}/account` | `now`, `revision`, balance, positions, orders, last bid and ask, and everything that filled |
| `POST /api/sessions/{id}/orders` | Place, change, cancel, close, part close, reverse. With `preview: true` it only tells what would happen |
| `PATCH /api/sessions/{id}` | `{name}`: rename |
| `GET /api/sessions/{id}/results?zone&asia&london&new_york&revision` | Statistics, splits, equity curve and trades. The settings are the timezone and session starts for the splits |
| `GET /api/sessions/{id}/trades.csv?zone&revision` | The trade list as a file |
| `PUT/PATCH /api/sessions/{id}/notes/{trade}` | `PUT {note, tags}` of one trade. `PATCH {opening, note, tags}` changes only what is given, and only if the trade is still the one with that `opening` in the results |
| `GET/PUT/DELETE /api/drawings` | Per symbol. `PUT {symbol, drawings}` adds or replaces by id, `DELETE {symbol, ids}` removes |
| `GET /api/drawings/places?symbol&tf&times&session&around` | How many candles start at or before each time, cut off at the session's `now`. Keeps a line in place while one end isn't loaded. With `around=true` also when the candles before and after it start, for times in a weekend. With `back=100` also `back`: the start of the candle that has 100 newer ones, or of the oldest, and how many it has. That is how the chart keeps its distance from the newest candle when the interval changes |
| `GET /api/indicators?symbol&tf&from&until&ask&session&candles` | Values, boxes and times for the candles in that range, cut off at the session's `now`. `ask` is a list, see `read` in `indicators.rs`. `candles=heikin` when those are on the chart |

`revision` stands for the session exactly as it is. The browser sends the one it shows with every move, order and question about results. If the session has changed since, for
example in another tab, nothing is done and the answer is 412. Then the browser first shows the session as it is now.

Only requests to `127.0.0.1` or `localhost` are answered, any other name gets 403. Else another website could use the app through a name of its own.

Times are unix seconds, UTC. Mistakes return 400 with a sentence a person can understand. While a session is open the browser uses only its session calls.

**lightweight-charts traps:** it treats all times as UTC, so give it the real times and shift them for the chosen timezone only where it writes them (`timeScale.ts`): in Karachi an hour came twice while the market was open.
Times must be strictly increasing. Daily and longer candles use their date and ignore the timezone. When older candles load, move the visible range by the number added, or the chart jumps.

---

## 8. Where this comes from

- TradingView's public chart page, opened 21 and 22 December 2026, and the user's own screenshot
- [TradingView: Bar Replay](https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/),
  [replay interval](https://www.tradingview.com/support/solutions/43000739158-how-to-select-replay-interval-for-the-bar-replay/),
  [trading on historical data](https://www.tradingview.com/support/solutions/43000691889-learn-to-trade-on-historical-data/)
- FX Replay: [replay bar](https://support.fxreplay.com/articles/mastering-the-replay-feature),
  [going back](https://support.fxreplay.com/articles/how-to-use-bar-replay---right-click-replay),
  [skipping ahead](https://support.fxreplay.com/articles/how-to-skip-ahead-go-to-sessions-future-date-price),
  [orders](https://support.fxreplay.com/articles/placing-buy-and-sell-orders-on-fx-replay)
