//! Statistics over closed trades. SPEC.md 5.4.
//!
//! A number that can't be worked out is None, so nothing here is ever NaN or infinite.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Datelike, NaiveTime, Timelike};
use chrono_tz::Tz;

use crate::{
    jumps::{Session, session_at},
    trading::{Account, Falls, Side, What},
};

/// A trade as the user counts them: everything that came from one order. Parts that were closed one after the other
/// are added up. If a part is still open, this is the closed rest of it.
#[derive(Debug, Clone, PartialEq)]
pub struct Closed {
    pub id: u32,
    pub side: Side,
    /// What was closed.
    pub units: i64,
    /// What is still open.
    pub open: i64,
    pub opened: u32,
    pub entry: i64,
    /// When the last part closed, and why.
    pub closed: u32,
    pub why: What,
    /// In points. Between points if parts closed at different prices.
    pub exit: f64,
    pub first_stop: Option<i64>,
    /// The one it had when the last part closed.
    pub target: Option<i64>,
    /// What all of it would have brought at the best and at the worst moment, see `Trade::reached`.
    pub reached: [f64; 2],
    pub commission: f64,
    pub profit: f64,
    /// What was at risk at first, in dollars.
    pub risk: Option<f64>,
    /// The profit counted in that.
    pub r: Option<f64>,
    pub unclear: bool,
}

/// Every trade of which something is closed, in the order in which their last part closed.
pub fn closed(account: &Account) -> Vec<Closed> {
    // By the number of the trade, with the place of its last part. There can be thousands.
    let mut by_id: HashMap<u32, (usize, Closed)> = HashMap::new();
    for (place, t) in account.trades.iter().enumerate() {
        let (units, exit, commission, profit, unclear) = by_id
            .get(&t.id)
            .map_or((0, 0.0, 0.0, 0.0, false), |(_, c)| (c.units, c.exit, c.commission, c.profit, c.unclear));
        let (all, profit) = (units + t.units, profit + t.profit);
        let risk = t.first_stop.map(|stop| account.terms.money((t.entry - stop).abs(), all)).filter(|risk| *risk > 0.0);
        let commission = commission + t.commission;
        let bring = |price: i64| account.terms.money((price - t.entry) * t.side.sign(), all) - commission;
        let sum = Closed {
            id: t.id,
            side: t.side,
            units: all,
            open: account.positions.iter().find(|p| p.id == t.id).map_or(0, |p| p.units),
            opened: t.opened,
            entry: t.entry,
            closed: t.closed,
            why: t.why,
            exit: (exit * units as f64 + t.exit as f64 * t.units as f64) / all as f64,
            first_stop: t.first_stop,
            target: t.target,
            reached: t.reached.map(bring),
            commission,
            profit,
            r: risk.map(|risk| profit / risk),
            risk,
            unclear: unclear || t.unclear,
        };
        by_id.insert(t.id, (place, sum));
    }
    let mut list: Vec<_> = by_id.into_values().collect();
    list.sort_unstable_by_key(|(place, _)| *place);
    list.into_iter().map(|(_, sum)| sum).collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct Statistics {
    pub trades: usize,
    pub wins: usize,
    pub losses: usize,
    pub net: f64,
    /// Of all trades, also those that ended at exactly zero. From 0 to 1.
    pub win_rate: Option<f64>,
    /// Everything won divided by everything lost. None without a loss.
    pub profit_factor: Option<f64>,
    /// Over the trades that had a stop loss.
    pub average_r: Option<f64>,
    /// What a trade brings on average.
    pub expectancy: Option<f64>,
    pub largest_win: Option<f64>,
    pub largest_loss: Option<f64>,
    pub winning_run: usize,
    pub losing_run: usize,
    /// Seconds from the entry to the last exit, nights and weekends included.
    pub average_time: Option<f64>,
}

/// Less than this is only what adding up fractions leaves behind.
const NOTHING: f64 = 1e-6;

pub fn statistics<'a>(trades: impl IntoIterator<Item = &'a Closed>) -> Statistics {
    let trades: Vec<_> = trades.into_iter().collect();
    let profits = || trades.iter().map(|t| t.profit);
    let (wins, losses) = (profits().filter(|p| *p > NOTHING), profits().filter(|p| *p < -NOTHING));
    // The sum of nothing is -0, which would show.
    let (won, lost) = (wins.clone().sum::<f64>() + 0.0, -losses.clone().sum::<f64>());
    let rs: Vec<_> = trades.iter().filter_map(|t| t.r).collect();
    let average = |sum: f64, count: usize| (count > 0).then_some(sum / count as f64);
    // One that ends at zero ends a run of either kind.
    let run = |good: fn(f64) -> bool| {
        let count = |(longest, now): (usize, usize), p| {
            let now = if good(p) { now + 1 } else { 0 };
            (longest.max(now), now)
        };
        profits().fold((0, 0), count).0
    };
    Statistics {
        trades: trades.len(),
        wins: wins.clone().count(),
        losses: losses.clone().count(),
        net: profits().sum::<f64>() + 0.0,
        win_rate: average(wins.clone().count() as f64, trades.len()),
        profit_factor: (lost > 0.0).then_some(won / lost),
        average_r: average(rs.iter().sum(), rs.len()),
        expectancy: average(profits().sum(), trades.len()),
        largest_win: wins.reduce(f64::max),
        largest_loss: losses.reduce(f64::min),
        winning_run: run(|p| p > NOTHING),
        losing_run: run(|p| p < -NOTHING),
        average_time: average(trades.iter().map(|t| (t.closed - t.opened) as f64).sum(), trades.len()),
    }
}

/// The balance after everything that closed, beginning with the balance at `start`.
pub fn curve(account: &Account, start: u32) -> Vec<(u32, f64)> {
    let mut balance = account.terms.balance;
    let start = account.trades.first().map_or(start, |t| start.min(t.closed));
    let after = account.trades.iter().map(|t| {
        balance += t.profit;
        (t.closed, balance)
    });
    std::iter::once((start, account.terms.balance)).chain(after).collect()
}

/// What the account was worth, open trades included, beginning with the balance at `start`: after everything that
/// filled, what stood out on each day in between, and now.
pub fn equity(account: &Account, start: u32) -> Vec<(u32, f64)> {
    let mut list = vec![(start, account.terms.balance)];
    for (i, m) in account.marks.iter().enumerate() {
        let mut points = vec![m.low, m.high, m.fall[0], m.fall[1]];
        if i == account.marks.len() - 1 {
            points.push(m.last);
        }
        points.sort_by_key(|(time, _)| *time);
        // Each minute has only one.
        points.dedup();
        list.extend(points);
    }
    // After going back to before the beginning.
    list[0].0 = list.iter().map(|(time, _)| *time).min().unwrap_or(start);
    list
}

/// The deepest fall in a list like those. None if nothing happened yet. For the whole account with its open trades it
/// is in `Account::falls`, which knows every minute.
pub fn drawdown(curve: &[(u32, f64)]) -> Option<(f64, f64)> {
    let mut falls = Falls::from(curve.first()?.1);
    curve[1..].iter().for_each(|(_, value)| falls.next(*value));
    (curve.len() > 1).then_some(falls.worst)
}

pub type Split = (&'static str, Vec<(String, Statistics)>);

const DAYS: [&str; 7] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/// The same trades in groups, by when they were opened on the clock of `zone`. The session is the one that started
/// last before that. A trade with more tags counts for each of them.
pub fn splits(
    trades: &[Closed],
    zone: Tz,
    starts: &[(Session, NaiveTime)],
    tags: &HashMap<u32, Vec<String>>,
) -> Vec<Split> {
    let clock = |t: &Closed| DateTime::from_timestamp(t.opened as i64, 0).unwrap_or_default().with_timezone(&zone);
    let group = |name, keys: &dyn Fn(&Closed) -> Vec<(u32, String)>| -> Split {
        let mut groups: BTreeMap<_, Vec<&Closed>> = BTreeMap::new();
        for t in trades {
            for key in keys(t) {
                groups.entry(key).or_default().push(t);
            }
        }
        (name, groups.into_iter().map(|((_, name), trades)| (name, statistics(trades))).collect())
    };
    vec![
        group("Side", &|t| vec![if t.side == Side::Buy { (0, "Long".into()) } else { (1, "Short".into()) }]),
        group("Session", &|t| {
            let session = session_at(t.opened, starts);
            session.map(|s| (s as u32, s.name().to_string())).into_iter().collect()
        }),
        group("Weekday", &|t| {
            let day = clock(t).weekday().num_days_from_monday();
            vec![(day, DAYS[day as usize].to_string())]
        }),
        group("Hour", &|t| {
            let hour = clock(t).hour();
            vec![(hour, format!("{hour:02}:00"))]
        }),
        group("Tag", &|t| match tags.get(&t.id) {
            Some(tags) if !tags.is_empty() => tags.iter().map(|tag| (0, tag.clone())).collect(),
            _ => vec![(1, "No tag".to_string())],
        }),
    ]
}
