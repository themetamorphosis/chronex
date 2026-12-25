//! Orders, positions and fills. The numbered rules are those of SPEC.md 5.1.
//!
//! A session is the list of what the user did. Everything else is worked out from that list and the prices, from
//! the start, every time. So stepping, jumping and going back can't give different results.
//!
//! Prices are whole points, like in `Minute`. A fill inside a minute gets the time at which that minute ended,
//! because that is what the clock says when the user first sees it.

use serde::{Deserialize, Serialize};
use tv_core::{Minute, Symbol};

use crate::clock::visible;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Buy,
    Sell,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Buy => Side::Sell,
            Side::Sell => Side::Buy,
        }
    }

    /// 1 if a rising price is good for it, -1 if a falling one is.
    pub fn sign(self) -> i64 {
        match self {
            Side::Buy => 1,
            Side::Sell => -1,
        }
    }
}

/// An order that waits for a price.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pending {
    Limit,
    Stop,
}

/// One thing the user did, with everything already in points and units. This is what gets saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Market {
        side: Side,
        units: i64,
        stop: Option<i64>,
        target: Option<i64>,
    },
    Place {
        side: Side,
        kind: Pending,
        price: i64,
        units: i64,
        stop: Option<i64>,
        target: Option<i64>,
    },
    /// How the order or position is from now on. A position has no `price`.
    Change {
        id: u32,
        price: Option<i64>,
        stop: Option<i64>,
        target: Option<i64>,
    },
    Cancel {
        id: u32,
    },
    Close {
        id: u32,
        units: i64,
    },
    Reverse {
        id: u32,
    },
}

/// What a session was started with.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Terms {
    pub symbol: Symbol,
    pub balance: f64,
    /// Dollars per lot for the whole trade: half is paid on entry, half on exit.
    pub commission: f64,
    /// In points.
    pub slippage: i64,
}

impl Terms {
    /// Rule 9. An exact whole number until the last division.
    pub fn money(&self, points: i64, units: i64) -> f64 {
        (points as i128 * units as i128) as f64 / 10f64.powi(self.symbol.decimals as i32)
    }

    /// Rule 10, for the whole trade.
    fn commission(&self, units: i64) -> f64 {
        self.commission * units as f64 / self.symbol.lot as f64
    }

    pub fn show(&self, price: i64) -> String {
        let scale = 10i64.pow(self.symbol.decimals);
        format!("{}.{:0width$}", price / scale, price % scale, width = self.symbol.decimals as usize)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Order {
    /// The position it becomes keeps this number.
    pub id: u32,
    pub side: Side,
    pub kind: Pending,
    pub price: i64,
    pub units: i64,
    pub stop: Option<i64>,
    pub target: Option<i64>,
    pub placed: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Position {
    pub id: u32,
    pub side: Side,
    pub units: i64,
    pub opened: u32,
    pub entry: i64,
    pub stop: Option<i64>,
    pub target: Option<i64>,
    /// The first stop loss it had on its losing side: 1R is the distance from the entry to here.
    pub first_stop: Option<i64>,
    /// The best and the worst price it could have closed at since the minute after its entry.
    pub reached: [i64; 2],
}

/// A closed position, or the closed part of one.
#[derive(Debug, Clone, PartialEq)]
pub struct Trade {
    pub id: u32,
    pub side: Side,
    pub units: i64,
    pub opened: u32,
    pub entry: i64,
    pub closed: u32,
    pub exit: i64,
    pub why: What,
    pub first_stop: Option<i64>,
    /// The target it had when this part closed.
    pub target: Option<i64>,
    /// As in `Position`, up to and with its exit. What else the minute of a stop loss or target reached isn't in it:
    /// nobody knows whether that was before or after.
    pub reached: [i64; 2],
    /// Entry and exit together, already taken off `profit`.
    pub commission: f64,
    pub profit: f64,
    /// One-minute prices can't tell what came first, so the worst was assumed.
    pub unclear: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum What {
    /// Opened by a market, limit or stop order.
    Market,
    Limit,
    Stop,
    /// Closed by the user, the stop loss or the target.
    Closed,
    StopLoss,
    Target,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Fill {
    pub time: u32,
    pub id: u32,
    pub what: What,
    /// The side of the position, also when it closes.
    pub side: Side,
    pub units: i64,
    pub price: i64,
    /// Only when something closed.
    pub profit: Option<f64>,
    pub unclear: bool,
}

/// Everything about the user's money at one moment.
#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub terms: Terms,
    /// The starting balance plus the profit of every closed trade.
    pub balance: f64,
    pub orders: Vec<Order>,
    pub positions: Vec<Position>,
    pub trades: Vec<Trade>,
    /// Oldest first.
    pub fills: Vec<Fill>,
    /// What it was worth while something was open, oldest first.
    pub marks: Vec<Mark>,
    /// The deepest fall of what it was worth, counted at the end of every minute.
    pub falls: Falls,
    /// The last visible minute.
    last: Minute,
    ids: u32,
}

/// What stands out in the equity of one day, each with its time. A day is cut in two where something filled.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mark {
    pub low: (u32, f64),
    pub high: (u32, f64),
    /// The deepest fall within the day, from where to where.
    pub fall: [(u32, f64); 2],
    pub last: (u32, f64),
    /// Right after something filled. Nothing is added to it.
    filled: bool,
}

/// The deepest fall from the highest value before it, in dollars and as a part of that value. The two can be different
/// falls.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Falls {
    highest: f64,
    pub worst: (f64, f64),
}

impl Falls {
    pub fn from(first: f64) -> Falls {
        Falls { highest: first, worst: (0.0, 0.0) }
    }

    pub fn next(&mut self, value: f64) {
        self.highest = self.highest.max(value);
        let fall = self.highest - value;
        self.worst = (self.worst.0.max(fall), self.worst.1.max(fall / self.highest));
    }
}

/// The account at `now`. Actions must be in order of time; later ones than `now` are left out. Like the clock itself,
/// they can only be where a minute ends.
/// An action that isn't possible is an error with a sentence for the user.
pub fn play(terms: &Terms, minutes: &[Minute], actions: &[(u32, Action)], now: u32) -> Result<Account, String> {
    let seen = visible(minutes, now);
    let first = actions.first().map_or(now, |(time, _)| *time).min(now);
    let last = *visible(seen, first).last().ok_or("There are no prices yet at that time.")?;
    let mut account = Account {
        terms: *terms,
        balance: terms.balance,
        orders: vec![],
        positions: vec![],
        trades: vec![],
        fills: vec![],
        marks: vec![],
        falls: Falls::from(terms.balance),
        last,
        ids: 0,
    };
    for (time, action) in actions.iter().take_while(|(time, _)| *time <= now) {
        if time % 60 != 0 {
            return Err(format!("An order can only be placed at a whole minute, and {time} isn't one."));
        }
        // Rule 4: only the minutes from here on can fill what the action changes.
        account.advance(minutes, *time);
        account.act(*time, action)?;
    }
    account.advance(minutes, now);
    Ok(account)
}

/// Rule 1: buys look at the ask, sells at the bid.
fn quotes(minute: &Minute, side: Side) -> [i64; 4] {
    match side {
        Side::Buy => minute.ask.map(i64::from),
        Side::Sell => minute.bid.map(i64::from),
    }
}

/// Where an order to buy or sell at `price` fills in this minute, before slippage.
/// Rules 5 and 6: at its price, or at the open if that is already past it. That is better for a limit or target and
/// worse for a stop, and the same sum for both.
fn touch(minute: &Minute, side: Side, kind: Pending, price: i64) -> Option<i64> {
    let [open, high, low, _] = quotes(minute, side);
    if waits_for_rise(side, kind) {
        (high >= price).then_some(open.max(price))
    } else {
        (low <= price).then_some(open.min(price))
    }
}

/// The price on the other side of the spread when `side` was at `price`. That is where a position that just opened
/// can close: past its stop loss if the minute opened there, or if the stop loss is closer than the spread.
/// The spread is the one at the open, the only moment at which both prices are known.
fn across(minute: &Minute, side: Side, price: i64) -> i64 {
    let ([open, ..], [other, high, low, _]) = (quotes(minute, side), quotes(minute, side.other()));
    (price - open + other).clamp(low, high)
}

fn waits_for_rise(side: Side, kind: Pending) -> bool {
    (side == Side::Buy) == (kind == Pending::Stop)
}

impl Account {
    /// The same account at a later `now`, if the user does nothing until then. An earlier one changes nothing.
    pub fn advance(&mut self, minutes: &[Minute], now: u32) {
        let done = minutes.partition_point(|m| m.time <= self.last.time);
        let until = visible(minutes, now).len().max(done);
        self.watch(&minutes[done..until]);
    }

    /// What a market order fills at right now. Rule 3.
    pub fn market(&self, side: Side) -> i64 {
        self.slipped(side, quotes(&self.last, side)[3])
    }

    fn slipped(&self, side: Side, price: i64) -> i64 {
        price + side.sign() * self.terms.slippage
    }

    /// What an order becomes a position at if it is filled at `price`. Rules 5 and 6: only a stop order slips.
    pub fn entry(&self, order: &Order, price: i64) -> i64 {
        match order.kind {
            Pending::Limit => price,
            Pending::Stop => self.slipped(order.side, price),
        }
    }

    /// What it would bring if it closed at the last bid or ask, less the half of the commission that is already paid.
    pub fn open_profit(&self, p: &Position) -> f64 {
        let price = quotes(&self.last, p.side.other())[3];
        self.terms.money((price - p.entry) * p.side.sign(), p.units) - self.terms.commission(p.units) / 2.0
    }

    /// The last visible bid and ask.
    pub fn bid_ask(&self) -> (i64, i64) {
        (quotes(&self.last, Side::Sell)[3], quotes(&self.last, Side::Buy)[3])
    }

    /// What a trade brings in all if it closes exactly at its stop loss (with slippage) or target (without).
    pub fn outcome(&self, side: Side, units: i64, entry: i64, exit: i64, why: What) -> f64 {
        let exit = if why == What::StopLoss { self.slipped(side.other(), exit) } else { exit };
        self.terms.money((exit - entry) * side.sign(), units) - self.terms.commission(units)
    }

    pub fn equity(&self) -> f64 {
        self.balance + self.positions.iter().map(|p| self.open_profit(p)).sum::<f64>()
    }

    /// Where a jump that starts at `time` has to stop.
    pub fn first_fill_after(&self, time: u32) -> Option<u32> {
        self.fills.iter().map(|f| f.time).find(|&t| t > time)
    }

    /// How many trades are opened or closed later than `time`, so going back to it undoes them.
    pub fn trades_after(&self, time: u32) -> usize {
        let mut ids: Vec<_> = self.fills.iter().filter(|f| f.time > time).map(|f| f.id).collect();
        ids.sort_unstable();
        ids.dedup();
        ids.len()
    }

    /// Rule 2: one minute after the other.
    fn watch(&mut self, minutes: &[Minute]) {
        for minute in minutes {
            if self.orders.is_empty() && self.positions.is_empty() {
                break;
            }
            let fills = self.fills.len();
            self.minute(minute);
            self.last = *minute;
            self.mark(minute.time + 60, fills);
        }
        if let Some(last) = minutes.last() {
            self.last = *last;
        }
    }

    /// Notes what it is worth now. There were `fills` before whatever happened last.
    fn mark(&mut self, time: u32, fills: usize) {
        let filled = self.fills.len() > fills;
        if self.positions.is_empty() && !filled {
            return;
        }
        let now = (time, self.equity());
        self.falls.next(now.1);
        // One second earlier, so that the end of a day still belongs to it.
        let day = |time: u32| (time - 1) / 86400;
        match self.marks.last_mut() {
            Some(last) if !filled && !last.filled && day(last.low.0) == day(time) => {
                if now.1 < last.low.1 {
                    last.low = now;
                }
                if now.1 > last.high.1 {
                    last.high = now;
                }
                if last.high.1 - now.1 > last.fall[0].1 - last.fall[1].1 {
                    last.fall = [last.high, now];
                }
                last.last = now;
            }
            _ => self.marks.push(Mark { low: now, high: now, fall: [now; 2], last: now, filled }),
        }
    }

    fn minute(&mut self, minute: &Minute) {
        let time = minute.time + 60;
        // First what was already open, so a position from this minute isn't looked at twice.
        for p in std::mem::take(&mut self.positions) {
            let out = p.side.other();
            let stop = p.stop.and_then(|price| touch(minute, out, Pending::Stop, price));
            let target = p.target.and_then(|price| touch(minute, out, Pending::Limit, price));
            match (stop, target) {
                // Rule 7.
                (Some(price), _) => {
                    self.exit(&p, p.units, time, self.slipped(out, price), What::StopLoss, target.is_some());
                }
                (None, Some(price)) => self.exit(&p, p.units, time, price, What::Target, false),
                (None, None) => {
                    let [_, high, low, _] = quotes(minute, out);
                    let reached = further(p.side, further(p.side, p.reached, high), low);
                    self.positions.push(Position { reached, ..p });
                }
            }
        }
        for order in std::mem::take(&mut self.orders) {
            let Some(price) = touch(minute, order.side, order.kind, order.price) else {
                self.orders.push(order);
                continue;
            };
            let what = if order.kind == Pending::Limit { What::Limit } else { What::Stop };
            let entry = self.entry(&order, price);
            let p = self.enter(order.id, order.side, order.units, time, entry, (order.stop, order.target), what);
            // Rule 8. The target has to wait for the next minute.
            let out = p.side.other();
            match p.stop.filter(|&stop| touch(minute, out, Pending::Stop, stop).is_some()) {
                Some(stop) => {
                    let there = across(minute, order.side, price);
                    let worst = if out == Side::Buy { stop.max(there) } else { stop.min(there) };
                    self.exit(&p, p.units, time, self.slipped(out, worst), What::StopLoss, true);
                }
                None => self.positions.push(p),
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn enter(
        &mut self,
        id: u32,
        side: Side,
        units: i64,
        time: u32,
        entry: i64,
        (stop, target): (Option<i64>, Option<i64>),
        what: What,
    ) -> Position {
        self.fills.push(Fill { time, id, what, side, units, price: entry, profit: None, unclear: false });
        Position {
            id,
            side,
            units,
            opened: time,
            entry,
            stop,
            target,
            first_stop: losing(side, entry, stop),
            reached: [entry; 2],
        }
    }

    /// Closes `units` of the position and books the trade. Removing them from the position is up to the caller.
    fn exit(&mut self, p: &Position, units: i64, time: u32, exit: i64, why: What, unclear: bool) {
        let commission = self.terms.commission(units);
        let profit = self.terms.money((exit - p.entry) * p.side.sign(), units) - commission;
        self.balance += profit;
        let (id, side) = (p.id, p.side);
        self.fills.push(Fill { time, id, what: why, side, units, price: exit, profit: Some(profit), unclear });
        self.trades.push(Trade {
            id,
            side,
            units,
            opened: p.opened,
            entry: p.entry,
            closed: time,
            exit,
            why,
            first_stop: p.first_stop,
            target: p.target,
            reached: further(p.side, p.reached, exit),
            commission,
            profit,
            unclear,
        });
    }

    /// What the user does at `time`, which must be the account's own.
    pub fn act(&mut self, time: u32, action: &Action) -> Result<(), String> {
        let fills = self.fills.len();
        self.change(time, action)?;
        if self.fills.len() > fills {
            self.mark(time, fills);
        }
        Ok(())
    }

    fn change(&mut self, time: u32, action: &Action) -> Result<(), String> {
        match *action {
            Action::Market { side, units, stop, target } => {
                let entry = self.market(side);
                self.check_stop(side, quotes(&self.last, side.other())[3], stop, "the current price")?;
                self.check_target(side, entry, target, "the entry")?;
                self.open(side, units, time, entry, stop, target);
            }
            Action::Place { side, kind, price, units, stop, target } => {
                self.check_order(side, kind, price, stop, target)?;
                self.ids += 1;
                self.orders.push(Order { id: self.ids, side, kind, price, units, stop, target, placed: time });
            }
            Action::Change { id, price, stop, target } => {
                if let Some(i) = self.orders.iter().position(|o| o.id == id) {
                    let Order { side, kind, price: old, .. } = self.orders[i];
                    let price = price.unwrap_or(old);
                    self.check_order(side, kind, price, stop, target)?;
                    let order = &mut self.orders[i];
                    (order.price, order.stop, order.target) = (price, stop, target);
                    return Ok(());
                }
                let i = self.find(id)?;
                if price.is_some() {
                    return Err("That order is already filled, so its price can't change.".to_string());
                }
                let p = &self.positions[i];
                let now = quotes(&self.last, p.side.other())[3];
                // What stays the same isn't checked: a target passed in the minute of the entry is still waiting.
                if stop != p.stop {
                    self.check_stop(p.side, now, stop, "the current price")?;
                }
                if target != p.target {
                    self.check_target(p.side, now, target, "the current price")?;
                }
                let p = &mut self.positions[i];
                (p.stop, p.target) = (stop, target);
                p.first_stop = p.first_stop.or(losing(p.side, p.entry, stop));
            }
            Action::Cancel { id } => {
                let i = self.orders.iter().position(|o| o.id == id);
                self.orders.remove(i.ok_or_else(|| format!("There is no waiting order {id}."))?);
            }
            Action::Close { id, units } => {
                let i = self.find(id)?;
                let p = self.positions[i].clone();
                if units < 1 || units > p.units {
                    return Err(format!("Position {id} has {} units, so {units} can't be closed.", p.units));
                }
                self.exit(&p, units, time, self.market(p.side.other()), What::Closed, false);
                self.positions[i].units -= units;
                self.positions.retain(|p| p.units > 0);
            }
            Action::Reverse { id } => {
                let i = self.find(id)?;
                let p = self.positions.remove(i);
                let (side, price) = (p.side.other(), self.market(p.side.other()));
                self.exit(&p, p.units, time, price, What::Closed, false);
                self.open(side, p.units, time, price, None, None);
            }
        }
        Ok(())
    }

    fn open(&mut self, side: Side, units: i64, time: u32, entry: i64, stop: Option<i64>, target: Option<i64>) {
        self.ids += 1;
        let p = self.enter(self.ids, side, units, time, entry, (stop, target), What::Market);
        self.positions.push(p);
    }

    fn find(&self, id: u32) -> Result<usize, String> {
        self.positions.iter().position(|p| p.id == id).ok_or_else(|| format!("There is no open position {id}."))
    }

    fn check_order(
        &self,
        side: Side,
        kind: Pending,
        price: i64,
        stop: Option<i64>,
        target: Option<i64>,
    ) -> Result<(), String> {
        let now = quotes(&self.last, side)[3];
        let above = waits_for_rise(side, kind);
        if (above && price <= now) || (!above && price >= now) {
            let kind = if kind == Pending::Limit { "limit" } else { "stop" };
            let place = if above { "above" } else { "below" };
            let (price, now) = (self.terms.show(price), self.terms.show(now));
            return Err(format!("A {} {kind} must be {place} the current price, {now}. {price} isn't.", name(side)));
        }
        self.check_stop(side, price, stop, "the order's price")?;
        self.check_target(side, price, target, "the order's price")
    }

    fn check_stop(&self, side: Side, from: i64, stop: Option<i64>, what: &str) -> Result<(), String> {
        self.check(side, side.other(), from, stop, "stop loss", what)
    }

    fn check_target(&self, side: Side, from: i64, target: Option<i64>, what: &str) -> Result<(), String> {
        self.check(side, side, from, target, "target", what)
    }

    /// `price` must lie above `from` if `towards` is a buy, below it if it is a sell.
    fn check(
        &self,
        side: Side,
        towards: Side,
        from: i64,
        price: Option<i64>,
        which: &str,
        what: &str,
    ) -> Result<(), String> {
        let Some(price) = price.filter(|price| (price - from) * towards.sign() <= 0) else { return Ok(()) };
        let place = if towards == Side::Buy { "above" } else { "below" };
        let (price, from) = (self.terms.show(price), self.terms.show(from));
        Err(format!("The {which} of a {} must be {place} {what}, {from}. {price} isn't.", name(side)))
    }
}

/// The best and worst price so far, and now also this one.
fn further(side: Side, [best, worst]: [i64; 2], price: i64) -> [i64; 2] {
    match side {
        Side::Buy => [best.max(price), worst.min(price)],
        Side::Sell => [best.min(price), worst.max(price)],
    }
}

fn losing(side: Side, entry: i64, stop: Option<i64>) -> Option<i64> {
    stop.filter(|stop| (entry - stop) * side.sign() > 0)
}

fn name(side: Side) -> &'static str {
    match side {
        Side::Buy => "buy",
        Side::Sell => "sell",
    }
}
