"""Reference candles, worked out separately from the app. Prints docs/golden.json.
Chart price = average of bid and ask. The trading day starts at 17:00 New York."""
import csv, gzip, json, datetime as d
from zoneinfo import ZoneInfo
NY, UTC = ZoneInfo("America/New_York"), d.timezone.utc

def load(sym):
    out = []
    for r in csv.DictReader(gzip.open(f"data/history/{sym}_M1.csv.gz", "rt")):
        out.append((int(r["time"]), *[(float(r["bid_" + k]) + float(r["ask_" + k])) / 2 for k in "ohlc"], int(r["volume"])))
    return out

def day_start(t):
    x = d.datetime.fromtimestamp(t, NY)
    day = x.date() if x.hour >= 17 else x.date() - d.timedelta(days=1)
    return int(d.datetime(day.year, day.month, day.day, 17, tzinfo=NY).timestamp())

def bucket(t, tf):
    s = day_start(t)
    if tf == "1D": return s
    if tf == "1W":
        x = d.datetime.fromtimestamp(s, NY).date()
        sunday = x - d.timedelta(days=(x.weekday() + 1) % 7)
        return int(d.datetime(sunday.year, sunday.month, sunday.day, 17, tzinfo=NY).timestamp())
    n = {"m": 60, "h": 3600}[tf[-1]] * int(tf[:-1])
    return s + (t - s) // n * n

def bar(rows, digits):
    return dict(open=round(rows[0][1], digits), high=round(max(r[2] for r in rows), digits), low=round(min(r[3] for r in rows), digits),
                close=round(rows[-1][4], digits), volume=sum(r[5] for r in rows), minutes=len(rows))

iso = lambda t: d.datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%dT%H:%MZ")
ts = lambda s: int(d.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
full = [("2024-02-14T13:30Z", tf) for tf in ("1m", "3m", "5m", "15m", "1h", "4h", "1D", "1W")] + [
    ("2024-03-08T16:00Z", "4h"), ("2024-03-11T13:00Z", "4h"), ("2024-03-11T13:00Z", "1D"),  # New York clocks change on 10 March
    ("2024-11-01T13:00Z", "4h"), ("2024-11-04T14:00Z", "4h"), ("2024-11-04T14:00Z", "1W"),  # and on 3 November
    ("2024-03-10T22:30Z", "1D")]  # Sunday evening belongs to Monday
partial = [("2024-02-14T13:47Z", tf) for tf in ("3m", "5m", "15m", "1h", "4h", "1D", "1W")]
res = {"note": "Prices are (bid+ask)/2. full = whole candle containing `at`. partial = what a replay stopped at `now` shows, using minutes that ended by then.",
       "full": [], "partial": []}
for sym, dig in (("EUR_USD", 6), ("XAU_USD", 4)):
    rows = load(sym)
    for at, tf in full:
        s = bucket(ts(at), tf)
        res["full"].append(dict(symbol=sym, tf=tf, at=at, start=iso(s), **bar([r for r in rows if abs(r[0] - s) < 9e5 and bucket(r[0], tf) == s], dig)))
    for now, tf in partial:
        n = ts(now); s = bucket(n - 60, tf)
        res["partial"].append(dict(symbol=sym, tf=tf, now=now, start=iso(s), **bar([r for r in rows if s <= r[0] and r[0] + 60 <= n], dig)))
print(json.dumps(res, indent=1))
