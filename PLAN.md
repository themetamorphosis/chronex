# Plan

Goal: your TradingView screen, at home, for EUR/USD and XAU/USD, with bar replay and trades you place by hand.

## How to use this

**For every step**
1. Start a new session in this folder with the model and effort shown in the table.
2. Paste this, with the right number:
   ```
   Do Step 1 from PLAN.md. Follow CLAUDE.md. Build only this step, check it yourself, then stop.
   ```
3. Go through **You check**. Don't accept a step because the report sounds good; look at the screen.
4. If all boxes pass, say:
   ```
   Step 1 is accepted. Commit it.
   ```
   If not, say exactly what you saw. To throw a step away completely: `Undo everything since the last commit`.

Opus is for the steps where a mistake is expensive. If credit is short, keep it for 2, 6, 9 and 12 and use Sonnet on high for the others.

Each step depends on the ones before it. Don't skip ahead.

| Step | You get | Model and effort | Second check with Astra |
|---|---|---|---|
| **A. The chart** | | | |
| 1 | Prices and timeframes, correct to the last digit | **Opus 5.6**, medium | |
| 2 | Your screen, with real candles | **Opus 5.6**, medium | |
| 3 | All intervals and smooth scrolling | Sonnet, medium | |
| 4 | Chart types, settings, themes, timezones | Sonnet, medium | |
| 5 | Date ranges, go to date, watchlist | Sonnet, medium | |
| **B. Replay** | | | |
| 6 | Replay clock (no screen yet) | **Opus 5.6**, high | optional, low |
| 7 | Replay on the chart | **Opus 5.6**, medium | |
| 8 | Jump to session, day or price | Sonnet, medium | |
| **C. Trading** | | | |
| 9 | Orders and fills (no screen yet) | **Opus 5.6**, high | **yes, medium** |
| 10 | Buy, sell, draggable stop and target | **Opus 5.6**, medium | |
| 11 | Results, trade list, saved sessions | Sonnet, medium | |
| **D. Drawing** | | | |
| 12 | Drawing base, trend line, horizontal ray | **Opus 5.6**, high | optional, medium |
| 13 | Your other 4 favorites and the favorites bar | Sonnet, medium | |
| 14 | Fibonacci, text, measuring and the rest | Sonnet, medium | |
| **E. Finishing** | | | |
| 15 | Indicators and session timings | Sonnet, medium | |
| 16 | One-click start and backup | Sonnet, low | |
| 17 | Fetch prices inside the app | **Opus 5.6**, medium | |
| **F. The feel of TradingView** | | | |
| 21 | Glide after letting go, smooth zoom | **Opus 5.6**, medium | |
| 22 | Changing interval as in TradingView | **Opus 5.6**, medium | |
| 23 | Keys and buttons for moving the chart | Sonnet, medium | |
| 24 | Keys for drawings, orders and pictures | Sonnet, medium | |
| 25 | Axes, legend and lines | Sonnet, medium | |
| 26 | How a replay starts, steps and plays | **Opus 5.6**, medium | |

**Good places to pause if credit runs low:** after 5 (a usable chart), after 11 (full manual backtesting), after 13 (with your own drawing tools).
If you need drawings before trades, do 12 and 13 right after 8.

---

# A. The chart

## Step 1: Prices and timeframes

**Read:** SPEC 2, 3, 7

**Build**
- Git repository with a first commit of the files that are already here. Check that `data/` is not included.
- `crates/core`: load the two history files; build every timeframe in SPEC 3.2, including months.
- `crates/server`: `serve`, with `/api/symbols` and `/api/candles` (`before`, `after`, `limit`).
- `crates/server`: `download`, which fills missing days, first of all the missing year of EUR/USD. Write to a new file, check it, then swap it in, so a crash can't damage the old one.

**Don't build:** any web page, replay or database tables.

**Must pass**
- All 30 `full` candles in `docs/golden.json`
- Paging back through all of EUR/USD on 5m gives every candle once, in order, same as loading it in one go
- A download interrupted halfway continues correctly and never reports success early
- 5000 candles of any timeframe in under 50 ms

**You check**
- [ ] The report shows the golden test passing, 30 of 30
- [ ] `/api/symbols` shows EUR/USD data up to this month

---

## Step 2: Your screen

**Read:** SPEC 1 (all), 7

**Build**
- The whole frame from SPEC 1.4 with the "My setup" theme, showing 4h EUR/USD candles that fill the window.
- Working: symbol button (switches EUR/USD and gold), crosshair, legend that follows it, price and time axes, mouse wheel zoom, drag to scroll, last price on the axis.
- Buttons whose step hasn't come yet are left out. Bars keep their size, so nothing moves later.

**Must pass**
- Screenshot at 1920x1080 next to `docs/reference/1-my-setup.png`: same bar sizes to within 2px, same candle style, no grid, no volume, no right panel.
- The colors on the page match SPEC 1.1, checked by reading pixels.

**You check**
- [ ] Put it next to your Brave window. It feels like the same program
- [ ] Rising candles look hollow, falling ones dark
- [ ] Gold and euro both show

---

## Step 3: Intervals and scrolling

**Read:** SPEC 3.2, 7 (traps)

**Build**
- Favorite intervals 1m 3m 5m 15m 1h 4h D W in the top bar, and the menu with all of them (`4-interval-menu.jpg`), where a star adds or removes a favorite.
- Typing a number on the chart opens the interval box: `7` Enter, `2h`, `1D`. Small `m` is minutes, capital `M` is months.
- Older candles load while scrolling left, newer ones while scrolling right, without a jump.
- Changing interval keeps the zoom and the distance from the newest candle (since Step 22, before that the date in view). Symbol, interval and position are remembered.

**Must pass**
- Every interval on both symbols; scroll back two years on 15m with no gap, repeat or jump
- Daily candles say Monday to Friday only

**You check**
- [ ] Click quickly through all intervals: always the right one, never stuck
- [ ] Compare the 4h and D candles of one week with TradingView: same shape and times. Tiny price differences are normal, since the feed is different

---

## Step 4: Chart types, settings, themes, timezones

**Read:** SPEC 1.1, 1.2, 7 (traps)

**Build**
- Chart types: bars, candles, hollow candles, line, line with markers, step line, area, baseline, columns, high-low, Heikin Ashi.
- Settings window: candle body, border and wick colors, background, grid, volume, crosshair, last price label, countdown. Themes: My setup, Light, Dark.
- Timezone menu, default UTC+6. Price axis menu: auto, invert, regular, percent, logarithmic (`6-price-scale-menu.jpg`), with `Alt+I`, `Alt+P`, `Alt+L`.
- Full screen (`Shift+F`), save image, `Alt+R` resets the view.

**Must pass:** switching type, theme or timezone never moves the visible range. Everything survives a reload.

**You check**
- [ ] Change a candle color, reload: still there
- [ ] All three themes are readable, menus too

---

## Step 5: Dates and watchlist

**Read:** SPEC 1.4, 3.2

**Build**
- Bottom bar: 1D on 1m, 5D on 5m, 1M on 30m, 3M on 1h, 6M on 2h, YTD and 1Y on D, 5Y on W, All on months. Counted from the newest candle, not today.
- Go to date (`Alt+G`), at any interval.
- Right strip with one icon: opens the watchlist with both symbols (last, change, change %) and below it day range and performance. Closed by default.

**You check**
- [ ] Go to 14 February 2024 on 1m, scroll both ways past a weekend: smooth
- [ ] Each range button shows the right period

**After this step you have a usable chart.**

---

# B. Replay

## Step 6: The replay clock

**Read:** SPEC 4, 7

**Build**
- `crates/sim`: `now`, step forward, step back, move to a time, unfinished candles.
- SQLite with sessions. The session calls in SPEC 7: create, list, open, delete, candles and move (`step`, `back`, `to`).

**Don't build:** any screen, orders, or jumps to a session or price.

**Must pass**
- All 14 `partial` candles in `docs/golden.json`
- Random test, 1000 times: no answer from any session call contains a minute after `now`, on any timeframe
- The last price is the same on all timeframes, at 200 random times
- Step forward then back returns to the same `now`, including across weekends, holidays and both clock changes
- Closing and restarting the server keeps the session

**You check**
- [ ] The report shows 14 of 14, and all four other tests

> **Astra, low (optional)**
> ```
> Read SPEC.md section 4, then review crates/sim and the session routes in crates/server. Review only, change nothing.
> Look for any way a price after `now` can reach the browser, unfinished candles built from the full candle, and wrong steps around weekends,
> gold's daily break and New York clock changes. Give file:line, an example with times, and a one-line fix for each.
> ```

---

## Step 7: Replay on the chart

**Read:** SPEC 1.4, 4.1 to 4.4

**Build**
- Replay button, blue line with scissors, start menu, replay bar, all keys and speeds, step size menu.
- Right-click a candle: Replay from here. "Continue" or "Start new" when opening Replay again.
- While replaying, every part of the screen uses the session calls. The watchlist shows prices at `now`.

**Must pass**
- In the browser's network log: no candle after `now`, including while switching interval during play
- 10 updates per second for one minute on 1m: no stutter, no skipped candle

**You check**
- [ ] Stop somewhere, note the last price, go through 1m, 15m, 4h and D: always the same price, and the last candle is unfinished
- [ ] Watch 4h while stepping 15m: the candle grows
- [ ] Nothing on screen gives away what comes next

---

## Step 8: Jumps

**Read:** SPEC 4.5

**Build:** the jump menu, session start times in Settings, and jump to a price with a limit. (Thin labels on the time axis where a session starts were built too, and removed later because the user didn't want them.)

**Must pass:** London and New York opens are right in January, in July, and in the two weeks of March when only New York has changed its clocks.

**You check**
- [ ] Jump to London, then New York: both land at the right time in UTC+6
- [ ] Jump to a price that is never reached: it says so and doesn't move

---

# C. Trading

## Step 9: Orders and fills

The most important step. A mistake here makes every result wrong without anyone noticing.

**Read:** SPEC 4.6, 5.1, 5.2

**Build:** in `crates/sim`, orders, positions, fills, account, and undo when going back. The orders call. No screen.

**Must pass**
- One test for each of the 10 fill rules, for long **and** short, with small made-up candles and the expected number worked out in a comment
- Risk sizing on both symbols: $100 risk with a 20 pip stop on EUR/USD is 0.50 lots; with a $5.00 stop on gold it is 0.20 lots
- Balance always equals the starting balance plus the sum of closed trades, over 1000 random sessions
- Playing minute by minute and jumping in one go give exactly the same trades
- Going back and forward again gives exactly the same result

**You check**
- [ ] Ask: `Show me each fill rule with its test and the numbers.` Read them. They should be how you'd expect a broker to behave

> **Astra, medium (don't skip)**
> ```
> Read SPEC.md sections 4.6 and 5.1, then review crates/sim and its tests. Review only, change nothing.
> For each of the 10 fill rules, for long and short, work out one example by hand and compare it with the code. Look for: wrong side of the spread, fills on
> minutes before the order, gaps filled at the stop price, stop and target in the same minute, commission counted twice, lot size for gold, rounding of risk
> size, and different results between stepping and jumping. For each problem give the numbers, the wrong and the right result, file:line and a fix.
> ```

---

## Step 10: Trading on the chart

**Read:** SPEC 5.2, 5.3

**Build:** Sell, spread and Buy at the top left; the order window; lines with labels, dragging and x; arrows for entries and exits; a bottom panel with open positions and orders.
Break-even, partial close, reverse, close all. Right-click a price: buy or sell limit or stop, whichever fits.

**Must pass:** the browser never works out a fill or balance itself. Dragging while playing pauses the replay. A stop on the wrong side is refused with a clear message.

**You check**
- [ ] Buy: the profit starts slightly below zero, by the spread
- [ ] Risk 1% of $10,000 and let the stop hit: you lose about $100
- [ ] Drag a stop, step on until it's hit: it fills at your line
- [ ] Step back before the trade: it asks, then the trade is gone and the balance is back

---

## Step 11: Results and sessions

**Read:** SPEC 5.4

**Build:** results panel, trade list with notes and tags, click a trade to see it, session list (new, open, rename, delete), CSV export.

**Must pass:** statistics tested with no trades, only wins, only losses, and one mixed list worked out by hand. Clicking an old trade doesn't move `now` or show later candles.

**You check**
- [ ] Add up a few trades yourself: it matches net profit and balance
- [ ] Close everything, start again, open the session: trades, notes and replay time are all there

**After this step you can do your manual backtesting here.**

---

# D. Drawing

## Step 12: Drawing base

**Read:** SPEC 6, 1.4

**Build:** everything in SPEC 6, with two tools: **trend line** and **horizontal ray**. Left bar with those, magnet, keep drawing, lock, hide, delete. Saving.
Each tool is one small file, so later tools can't break the base.

**Must pass:** draw on 4h, check on 15m and D, change timezone, log scale, reload, scroll back to load more: the points stay on the same candles. Undo and redo 20 mixed actions.

**You check**
- [ ] Draw from a high to a low on 4h: on 15m it touches the same high and low
- [ ] Draw and drag fast: it never scrolls the chart by accident

> **Astra, medium (optional)**
> ```
> Read SPEC.md section 6, then review web/src/drawings. Review only, change nothing.
> Look for points that move between timeframes or timezones, after older candles load or during replay; points right of the last candle; clicks that miss on
> the log scale; undo mistakes; saves arriving in the wrong order. Give file:line and a one-line fix, then the biggest risk before more tools are added.
> ```

---

## Step 13: Your favorites

**Read:** SPEC 1.4, 5.3, 6

**Build**
- **Rectangle, long position, short position, brush**, and the draggable favorites bar with your six tools in your order.
- Long and short position show pips, $, % and risk/reward, using the account size and risk, and have "Place order".
- A star in each tool group adds it to the favorites bar.

**You check**
- [ ] The favorites bar looks and works like yours in TradingView
- [ ] Draw the same long position in both: same risk/reward
- [ ] "Place order" fills in the three prices correctly

---

## Step 14: More tools

One group per session. Paste: `Do Step 14, group 1, from PLAN.md. Follow CLAUDE.md.`

1. Horizontal line, vertical line, cross line, ray, extended line, arrow, info line
2. Fibonacci retracement and extension with editable levels, text, note
3. Measure (price, %, candles, time), price range, date range, zoom in
4. Parallel channel, ellipse, triangle, path, highlighter
5. Only if you want them: pitchfork, Gann fan, Fibonacci channel and time zones

**You check**
- [ ] Same Fibonacci points in TradingView: same level prices

---

# E. Finishing

## Step 15: Indicators and session timings

**Before you start:** your setup has two timing indicators, *LIT - Timings* and *FX SPEEDRUNNER - TIMINGS*. They were hidden in the screenshot, so nobody knows yet what they draw.
Turn each one on, take a screenshot, note its settings, and paste them into the session. Build only what the pictures show; don't copy their code.

**Build**
- Session timings: boxes or lines for chosen hours, each with a name, city, start, end and color.
- EMA, SMA, RSI, MACD, ATR, Bollinger Bands, VWAP with a reset at 17:00 New York, previous day and week high and low. Worked out in Rust, only up to `now`.
- Indicator window with search; hide, settings and remove in the legend; separate panes that can be resized.

**Must pass:** each tested against values worked out by hand; a closed candle's value never changes later.

**You check**
- [ ] Timings match your TradingView ones on the same day, once in summer and once in winter

---

## Step 16: Start and backup

**Build:** one script and a desktop icon that start the app and open it; a daily copy of `data/app.db`, keeping 14; a list of keys (`Ctrl+/`); a short README.

**Must pass:** restore a backup into a temporary folder and open a session from it. The app can't be reached from other computers.

---

## Step 17: Fetch prices inside the app

Read SPEC.md sections 3.3, 3.4 and 7.

**Build:** the window **Price data**: choose how much history, press Fetch, and watch a smooth bar with the time left. The app starts without any prices
and asks for them, so a new copy needs no command for its prices.

**Must pass**
- An empty data folder becomes a working chart with only clicks
- Stopping, a lost connection and a refusal all keep the finished days, and none of them looks like success
- An open replay stays where it was, and still gets nothing from after its time

**You check**
- [ ] Choose more years than you have, press Fetch, and use the chart meanwhile

---

## Step 18: Ready-made downloads

Read SPEC.md sections 2, 2.1 and 3.4.

**Build:** one program for Windows and one for Linux with the page inside, made and tested by GitHub for every version. Nobody needs Rust, Node.js or `make` to use the app.

**Must pass**
- The program starts from an empty folder, opens the browser, and fetches prices with only clicks, on both systems
- A second start only opens the one that runs. A newer version keeps the prices and the saved work

**You check**
- [ ] Download it from GitHub on a Windows computer and start it

---

## Step 19: The report

Read SPEC.md sections 1.1, 1.2, 4.1, 5.4 and 5.5.

**Build:** the report page of SPEC.md 5.5, opened by **Report** in Results, with Save (PDF, web page, CSV) and Share (picture).

**Must pass**
- Its numbers are those of the server, also for every side, session, weekday, hour and tag
- A saved page works without the server and holds nothing from after the replay time
- The PDF is complete when it is printed right after opening

**You check**
- [ ] Open the report of a real backtest, click around in it, save it as a web page and open that file

---

## Step 20: A download for Macs

Read SPEC.md section 2.1.

**Build:** the ready-made program for Macs with Apple silicon (M1 and newer), installed from Terminal. Not for Intel Macs.

**Must pass**
- On GitHub's Mac, the same tests as for the other two, and the icon starts chronex
- Uninstalling leaves nothing, and leaves an icon alone that starts another copy

**You check**
- [ ] Install it on a MacBook with the command in the README and start it with the icon

---

# F. The feel of TradingView

Compared on 30 December 2026: TradingView's public chart page and this app side by side, with the same drags, wheel turns, keys and interval changes,
reading scroll position and zoom in every frame. Then again in your own TradingView, with 19 slides of your own hand. **(measured)** numbers come from that.

**What was found**

| | TradingView | Here |
|---|---|---|
| Letting go of a moving chart | glides on sideways, up to 145 pixels, and stands still after 0.3 to 0.4 s | stops dead, with either button |
| Wheel zoom | eases into the new zoom | jumps |
| `Ctrl` + wheel | zooms at the mouse | same as without `Ctrl` |
| `Shift` + wheel | moves the chart sideways | nothing |
| Arrow keys without a selected drawing | move and zoom the chart | nothing |
| Changing interval, scrolled back | same zoom, same number of candles from the newest | the date in the middle stays. From 4h to D that left 71 candles of empty space |
| Changing interval, prices scaled by hand | the prices stay | thrown away, fitted again |
| Changing interval, what you see | new candles after about 0.24 s; zoom, distance and hand-scaled prices never move | for one frame the new prices at the old place, then a jump |
| Buttons at the bottom of the chart | zoom, scroll, reset and "to the newest candle", on hover | none |
| Moving with the right button, prices scaled by hand | not known, see below | sideways only. The left button moves up and down too |
| Label of the last price | takes the candle's color: dark box and dotted line after a falling candle. After a rising one it has the color of the background and only looks like plain text | always plain text |
| Starting a replay | the chosen candle stays put, then slides to the right edge in 1 s, 10 candles from it | stays where it was clicked |
| Stepping with much room at the right | the new candle goes into the room, the chart stands still until 10 candles are left | the chart moves with every step |

**Not known**
- The right button in TradingView: the browser reported all your slides as the left button. Here both buttons get the same glide.
- TradingView's trading lines: there were none on your chart, and no order was placed to see them.
- Replay on intervals below a day: your plan doesn't include it. Replay was checked on D and W.

---

## Step 21: Smooth motion

**Read:** the table above, SPEC 7 (traps)

**Build:** one small file, `web/src/chart/Motion.ts`, that alone moves the chart over time.
- **Glide** after letting go, with the left and the right button. The speed falls by a factor of 0.987 every millisecond and starts at 1.9 pixels per millisecond
  at most, so the fastest flick goes about 145 pixels further (measured on your slides). Sideways only: up and down stops at once (measured).
  Holding the mouse still before letting go: no glide (measured with a simulated drag).
  Don't switch on the library's own `kineticScroll.mouse`: it slows down with 0.997, so the same flick would go about four times as far.
- **Wheel zoom**: each notch x 1.10, eased over about 0.25 s, quick notches add up (measured). The right edge stays, as now. With `Ctrl` the candle under the mouse stays.
- `Shift` + wheel: 80 pixels sideways per notch, at once (measured).
- The right button moves the chart up and down too when the prices were scaled by hand.
- The fitted price axis eases too. TradingView says that it does; the curve wasn't measured, so this comes last and is left out if it stutters.
- Settings: **Smooth zoom and scroll**, on by default as in TradingView. Off when the computer is set to less movement.

**Must pass**
- A press, wheel turn, key, interval change or replay step stops a glide at once
- Older candles that load during a glide don't make it jump, and in a replay nothing after `now` is asked for
- A right click without moving still opens the menu. Drawing or dragging a drawing never glides
- 60 frames per second on 1m with 20,000 candles loaded

**You check**
- [ ] Flick the chart in both programs, slow and fast: the same feel

---

## Step 22: Changing interval

**Read:** SPEC 4.3, 7 (traps)

**Changes an earlier decision.** Step 3 says "Changing interval keeps the same date in view", and a test in `web/tests/intervals.test.mjs` checks that.
That sentence and that test were rewritten for the new rule.

**Build**
- The zoom and the number of candles between the newest one and the right edge stay the same (measured, also in your account and during a replay). So at the newest candle you stay there, on every interval.
- Prices scaled by hand stay until Auto, reset or another symbol (measured for intervals).
- Candles, place and prices change in one frame. Never the new prices at the old place.
- Settings: **Keep the left edge when changing interval**, off by default as in TradingView, and off in yours. With it the date at the left edge stays, for studying one day on several intervals.
- Too few candles for that place, such as from 1m far back to 1M: the oldest candles, never an empty chart. (Our choice, not measured.)
- Go to date, the date ranges and starting a replay stay as they are.

**Must pass**
- 4h, 1h, 15m, D and back to 4h, at the newest candle, scrolled back, and with prices scaled by hand: zoom and distance the same every time, and the start is reached again exactly
- The same during a replay: the last price is equal on every interval, and nothing after `now` is loaded
- Every frame of a change shows either the old chart or the new one

**You check**
- [ ] Do the same changes in both programs, scrolled back and not

---

## Step 23: Keys and buttons for moving

**Build**
- `Left`/`Right` one candle, at once. `Ctrl+Left`/`Ctrl+Right` about 400 pixels, eased over 0.75 s. `Ctrl+Up`/`Ctrl+Down` zoom by 1.23, eased over 0.2 s (all measured).
  A selected drawing still takes the plain arrows.
- `Alt+Shift+Right` to the newest candle, eased over 1 s (measured), `Alt+Shift+Left` to the first one. In a replay the newest is the one at `now`.
- Near the bottom of the chart on hover: zoom out, zoom in, left, right, and reset once something was moved. A button at the right to the newest candle while it is out of view.
- `,` opens the interval box, `/` Indicators, any letter the symbol menu (not during a replay). All of them in the list of keys.

**Must pass**
- No key acts while typing, in a window or on a selected text drawing. `Shift` with arrows still steps the replay

---

## Step 24: Keys for drawings, orders and pictures

**Build**
- `Ctrl+C`, `Ctrl+V` for drawings. Pressing the wheel on a drawing deletes it, `Ctrl+Alt+H` hides all.
- While replaying: `Shift+T` order window, `Shift+B` and `Shift+S` open it as buy or sell. (Our choice: TradingView sends the order at once. Here you still confirm.)
- `Ctrl+Alt+S` saves the picture, `Ctrl+Shift+S` copies it.

**Must pass**
- Paste and delete are one undo each. Locked drawings stay. A pasted drawing never lies exactly on the old one

---

## Step 25: Axes, legend and lines

**Build**
- **The last price takes the color of its candle** (measured): name and price in a box of the falling candle's color with white text, and a dotted line across the
  chart. After a rising candle the box has the background's color, so My setup looks as now. This corrects "plain text" and "price line: none" in SPEC 1.1.
- Round prices in bold on the price axis, as in your screenshot (1.08000, 1.09000).
- **A** and **L** on the price axis on hover: fit the prices, logarithmic.
- Hold the mouse still on a candle: a small box with date, open, high, low, close and change.
- Click on the name in the legend for the symbol menu, on the interval for the interval box.
- Double click on an indicator's pane makes it large and small again.
- Settings, all off by default as in TradingView: previous day's close, highest and lowest price on screen, bid and ask lines (while replaying), day separators, fixed
  price-to-time ratio. Margins top and bottom, TradingView's standard is 10% and 8%.

**Must pass**
- In a replay every one of these lines uses only candles up to `now`

**You check**
- [ ] Put both programs next to each other for ten minutes and write down what still feels different

---

## Step 26: How a replay moves

**Read:** SPEC 4.2 to 4.5

**Build**
- **Start:** the chosen candle first stays where it is, then the chart slides until it is 10 candles from the right edge. 1 s, very soft at both ends:
  ease-in-out with the fifth power (measured).
- **Step:** with more than 10 candles of room at the right the chart stands still and the new candle goes into the room. From 10 on the chart moves by one candle,
  at once. Scrolled back, the view stays where it is. (Measured with 60 and with 10 candles of room. That it changes at exactly 10, its standard margin, is assumed.)
- **Speeds:** 3x is an update every 300 ms, 0.3x every 3 s (measured). Now it is 333 ms and 3.33 s. The others are right.
- **Step menu:** also 5 and 10 candles at once, to the end of the session, and an own number.
- **Bar:** in a row of its own under the chart, so it covers no candles. While choosing a start, its time is on the time axis in a blue label.

**Must pass**
- Steps of several candles still check trades minute by minute and stop where an order fills
- 10 updates per second for one minute on 1m: no stutter, also while sliding the chart

**You check**
- [ ] Start a replay on D in both programs, step twenty times, with little and with much room at the right

---

# Not planned

Live prices, alerts, seconds candles, and anything automatic. Live prices would need an OANDA v20 account or a bridge to your MT5 demo; ask when you want it.
