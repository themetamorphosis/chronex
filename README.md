<p align="center">
  <img src="docs/readme/banner.svg" alt="chronex: replay old prices and place every trade by hand" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Rust-2024-414141?logo=rust&logoColor=white" alt="Rust 2024">
  <img src="https://img.shields.io/badge/React-19-414141?logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-7-414141?logo=typescript&logoColor=white" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/SQLite-one_file-414141?logo=sqlite&logoColor=white" alt="SQLite, one file">
</p>

chronex is a charting app for **manual backtesting** of EUR/USD and XAU/USD. Go back to any day in the history, step forward candle by
candle, and trade as if it were live. It runs on your own computer, with no account and no subscription.

<p align="center">
  <img src="docs/readme/replay.gif" alt="A replay in chronex: stepping through 15-minute candles, buying with 1% risk, reaching the target and opening the results" width="100%">
</p>
<p align="center"><sub>Recorded in the app: EUR/USD on 16 June 2025, a buy with 1% risk and a target of 2R.</sub></p>

## What it does

<table>
  <tr>
    <td width="72"><img src="docs/readme/icons/replay.svg" width="56" alt=""></td>
    <td><b>Replay</b><br>Play, step forward or step back, at up to 10 updates a second. Watch 1h candles while stepping 5 minutes at a time.</td>
    <td width="72"><img src="docs/readme/icons/jump.svg" width="56" alt=""></td>
    <td><b>Jumps</b><br>Skip to the next Asia, London or New York session, the next day or week, a date, or a price. A jump stops if one of your orders fills.</td>
  </tr>
  <tr>
    <td><img src="docs/readme/icons/trade.svg" width="56" alt=""></td>
    <td><b>Trading</b><br>Market, limit and stop orders, sized in lots, units or risk. Drag the stop loss and target on the chart.</td>
    <td><img src="docs/readme/icons/results.svg" width="56" alt=""></td>
    <td><b>Results</b><br>Win rate, profit factor, average R, drawdown and an equity curve, split by weekday, hour, session and tag. Exports to CSV.</td>
  </tr>
  <tr>
    <td><img src="docs/readme/icons/draw.svg" width="56" alt=""></td>
    <td><b>Drawings</b><br>Lines, channels, Fibonacci, shapes, text, and long and short positions. They stay in place on every timeframe.</td>
    <td><img src="docs/readme/icons/indicators.svg" width="56" alt=""></td>
    <td><b>Indicators</b><br>EMA, SMA, Bollinger Bands, VWAP, RSI, MACD, ATR, previous day and week levels, and session timings.</td>
  </tr>
  <tr>
    <td><img src="docs/readme/icons/candles.svg" width="56" alt=""></td>
    <td><b>Charts</b><br>Timeframes from 1 minute to 12 months, 11 chart types, and three themes with colors you can change.</td>
    <td><img src="docs/readme/icons/lock.svg" width="56" alt=""></td>
    <td><b>Private</b><br>The server only listens on <code>127.0.0.1</code>. Your sessions and drawings stay in one file on your disk.</td>
  </tr>
</table>

<details>
<summary><b>More pictures</b></summary>
<br>

The dark theme, with a Fibonacci retracement and a rectangle:

<img src="docs/readme/dark.png" alt="The dark theme with drawings on the chart" width="100%">

The results of a session:

<img src="docs/readme/results.png" alt="Statistics, equity curve and splits below the chart" width="100%">

</details>

## Why you can trust a result

- **No peeking.** During a replay, the server never sends the browser a price from after the replay time. An unfinished candle is built
  only from the minutes that have passed.
- **Real spread.** Buys fill at the ask and sells at the bid, checked on one-minute prices whatever timeframe is on screen.
- **No lucky guesses.** If a minute touches both the stop loss and the target, the stop loss counts and the trade is marked "unclear".
- **Gaps cost money.** If the price jumps past your stop, you get the worse price.
- **Going back undoes trades.** Step back past a trade and it is removed, after asking you.

Swap is not counted. The full rules are in [SPEC.md](SPEC.md), section 5.

## Getting started

You need [Rust](https://rustup.rs) 1.89 or newer, [Node.js](https://nodejs.org) 22.12 or newer, and `make`. The commands below are for Linux.

**1. Get the code and build it**

```bash
git clone https://github.com/themetamorphosis/chronex.git
cd chronex
npm --prefix web ci
make build
```

**2. Create the price files**

Prices are not in this repository. The downloader extends files that already exist, so a new copy first needs one real minute for each symbol.

> [!WARNING]
> Only do this in a new copy. It overwrites the price files in `data/history`.

```bash
mkdir -p data/history
columns=time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume
printf '%s\n' $columns 1704146400,1.10427,1.10429,1.10425,1.10429,1.10481,1.10481,1.10476,1.1048,11800 | gzip > data/history/EUR_USD_M1.csv.gz
printf '%s\n' $columns 1704150000,2062.598,2064.525,2062.405,2064.235,2064.562,2065.645,2064.075,2065.185,63 | gzip > data/history/XAU_USD_M1.csv.gz
```

**3. Download the history**

```bash
target/release/chronex download
```

This fetches every day from January 2024 up to yesterday from Dukascopy, for free. If it stops, run it again and it continues where it left
off. If the source refuses because of too many requests, add `--pause 2`. For older prices, add for example `--from 2015-01-01`.

**4. Start it**

```bash
./chronex.sh
```

This opens chronex in your browser. Once a day it first downloads the newest prices. Close the terminal window to stop it.

For an icon on the desktop and in the app menu, run this once:

```bash
./chronex.sh install
```

To start only the server, for example on another port, use `target/release/chronex serve --port 8090`.

## Your first replay

1. Click **Replay** in the top bar, then click the candle where you want to start.
2. Press <kbd>Shift</kbd> + <kbd>→</kbd> to step forward, or <kbd>Shift</kbd> + <kbd>↓</kbd> to let it play.
3. Click **Buy** or **Sell**, and set the size, stop loss and target.
4. When you're done, click the balance in the bottom bar to see your trades and results.

## Keys

| Replay and chart | | Drawing | |
|---|---|---|---|
| <kbd>Shift</kbd> + <kbd>↓</kbd> | Play or pause | <kbd>Alt</kbd> + <kbd>T</kbd> | Trend line |
| <kbd>Shift</kbd> + <kbd>→</kbd> | Step forward | <kbd>Alt</kbd> + <kbd>H</kbd> | Horizontal line |
| <kbd>Shift</kbd> + <kbd>←</kbd> | Step back | <kbd>Alt</kbd> + <kbd>J</kbd> | Horizontal ray |
| <kbd>Alt</kbd> + <kbd>G</kbd> | Go to a date | <kbd>Alt</kbd> + <kbd>V</kbd> | Vertical line |
| <kbd>Alt</kbd> + <kbd>R</kbd> | Reset the view | <kbd>Alt</kbd> + <kbd>C</kbd> | Cross line |
| <kbd>Alt</kbd> + <kbd>I</kbd> | Invert the price axis | <kbd>Alt</kbd> + <kbd>F</kbd> | Fibonacci |
| <kbd>Alt</kbd> + <kbd>P</kbd> | Percent axis | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>R</kbd> | Rectangle |
| <kbd>Alt</kbd> + <kbd>L</kbd> | Logarithmic axis | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> | Undo / redo |
| <kbd>Shift</kbd> + <kbd>F</kbd> | Full screen | <kbd>Delete</kbd> | Remove the drawing |

Press <kbd>Ctrl</kbd> + <kbd>/</kbd> in the app to see the list of keys. To change the timeframe, type it on the chart: `7`, `2h` or `1D`, then <kbd>Enter</kbd>.

## How it's built

The server decides and the browser only draws. Replay time, fills and balances are worked out in Rust, where they can be tested.

```mermaid
flowchart LR
    D[(Price files)] --> C[core<br>candles, indicators]
    C --> S[server<br>web server, download]
    M[sim<br>replay, orders, results] --> S
    B[(app.db<br>sessions, drawings)] <--> S
    S <-->|only prices up to now| W[web<br>React, chart]
```

| Folder | What is in it |
|---|---|
| `crates/core` | Reads the price files, builds timeframes, works out indicators |
| `crates/sim` | The replay clock, orders, fills and statistics |
| `crates/server` | The web server, saved work and the history download |
| `web/src` | The page: chart, drawings, trading, results |
| `data` | Prices and your saved work, not in git |

## Backups

Your sessions and drawings are in `data/app.db`. Every day you use the app, it saves a copy in `data/backups` and keeps the newest 14.
To go back to one, stop the app and copy it over `data/app.db`, with the date you want:

```bash
rm -f data/app.db-journal && cp data/backups/app-2026-12-23.db data/app.db
```

## Working on it

```bash
make verify
```

This runs every check: formatting, lint, the Rust tests, and tests that click through the app in a real browser. It needs the
price history, and Brave, Chrome or Chromium.

[SPEC.md](SPEC.md) says how everything must behave and [PLAN.md](PLAN.md) lists the steps it was built in.

## Credits

Charts are drawn by [Lightweight Charts](https://github.com/tradingview/lightweight-charts), under the Apache License 2.0. See
[THIRD-PARTY.md](THIRD-PARTY.md). Prices come from [Dukascopy](https://www.dukascopy.com). chronex is not affiliated with TradingView or
Dukascopy, and nothing in it is financial advice.
