//! What the order window asks for, turned into exact points and units. SPEC.md 5.2.

use crate::trading::{Account, Action, Pending, Side};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Size {
    Lots(f64),
    Units(f64),
    /// Dollars lost if the stop loss is hit.
    Risk(f64),
    /// The same, in % of the balance.
    RiskPercent(f64),
}

/// A stop loss or target. Distances count from the entry: the fill of a market order, the price of a waiting one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Level {
    Price(f64),
    Pips(f64),
    /// Times the distance from the entry to the stop loss. Only for a target.
    R(f64),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Ask {
    /// Without `at` a market order.
    Place {
        side: Side,
        at: Option<(Pending, f64)>,
        size: Size,
        stop: Option<Level>,
        target: Option<Level>,
    },
    /// What is None stays as it is. A stop loss or target of `Some(None)` is taken away.
    Change {
        id: u32,
        price: Option<f64>,
        stop: Option<Option<Level>>,
        target: Option<Option<Level>>,
    },
    Cancel {
        id: u32,
    },
    /// Without a size all of it.
    Close {
        id: u32,
        size: Option<Size>,
    },
    CloseAll,
    /// Moves the stop loss to the entry.
    BreakEven {
        id: u32,
    },
    Reverse {
        id: u32,
    },
}

const MOST_LOTS: i64 = 10_000;
/// 0.01 lot.
const STEPS: i64 = 100;

impl Account {
    /// The actions that do what was asked. Whether they are possible is up to `play`.
    pub fn actions(&self, ask: &Ask) -> Result<Vec<Action>, String> {
        let one = |action| Ok(vec![action]);
        match *ask {
            Ask::Place { side, at, size, stop, target } => {
                let entry = match at {
                    Some((_, price)) => self.points(price)?,
                    None => self.market(side),
                };
                let stop = stop.map(|level| self.level(level, side.other(), entry, None)).transpose()?;
                let risk = stop.map(|stop| (entry - stop).abs());
                let target = target.map(|level| self.level(level, side, entry, risk)).transpose()?;
                let units = self.units(size, risk)?;
                one(match at {
                    Some((kind, _)) => Action::Place { side, kind, price: entry, units, stop, target },
                    None => Action::Market { side, units, stop, target },
                })
            }
            Ask::Change { id, price, stop, target } => {
                let price = price.map(|price| self.points(price)).transpose()?;
                let (side, entry, old, first_stop) = if let Some(o) = self.orders.iter().find(|o| o.id == id) {
                    (o.side, price.unwrap_or(o.price), (o.stop, o.target), None)
                } else if let Some(p) = self.positions.iter().find(|p| p.id == id) {
                    (p.side, p.entry, (p.stop, p.target), p.first_stop)
                } else {
                    return Err(format!("There is no order or open position {id}."));
                };
                let stop = match stop {
                    Some(level) => level.map(|l| self.level(l, side.other(), entry, None)).transpose()?,
                    None => old.0,
                };
                let risk = first_stop.or(stop).map(|stop| (entry - stop).abs());
                let target = match target {
                    Some(level) => level.map(|l| self.level(l, side, entry, risk)).transpose()?,
                    None => old.1,
                };
                one(Action::Change { id, price, stop, target })
            }
            Ask::Cancel { id } => one(Action::Cancel { id }),
            Ask::Close { id, size } => {
                let units = match size {
                    Some(size) => self.units(size, None)?,
                    None => self.position(id)?.units,
                };
                one(Action::Close { id, units })
            }
            Ask::CloseAll if self.positions.is_empty() => Err("There is no open position to close.".to_string()),
            Ask::CloseAll => Ok(self.positions.iter().map(|p| Action::Close { id: p.id, units: p.units }).collect()),
            Ask::BreakEven { id } => {
                let p = self.position(id)?;
                one(Action::Change { id, price: None, stop: Some(p.entry), target: p.target })
            }
            Ask::Reverse { id } => one(Action::Reverse { id }),
        }
    }

    fn position(&self, id: u32) -> Result<&crate::Position, String> {
        self.positions.iter().find(|p| p.id == id).ok_or_else(|| format!("There is no open position {id}."))
    }

    /// The nearest price that exists.
    fn points(&self, price: f64) -> Result<i64, String> {
        self.price_exists(price * 10f64.powi(self.terms.symbol.decimals as i32))
    }

    fn price_exists(&self, points: f64) -> Result<i64, String> {
        let most = 1e6 * 10f64.powi(self.terms.symbol.decimals as i32);
        let whole = points.round();
        if (1.0..=most).contains(&whole) { Ok(whole as i64) } else { Err("That price isn't possible.".to_string()) }
    }

    /// `towards` is a buy for a level above the entry.
    fn level(&self, level: Level, towards: Side, entry: i64, risk: Option<i64>) -> Result<i64, String> {
        let (distance, unit) = match level {
            Level::Price(price) => return self.points(price),
            Level::Pips(pips) => (pips, self.terms.symbol.pip * 10f64.powi(self.terms.symbol.decimals as i32)),
            Level::R(times) => (times, risk.ok_or("R can only be used for a target, with a stop loss.")? as f64),
        };
        if distance.is_nan() || distance <= 0.0 {
            return Err("The distance to a stop loss or target must be more than 0.".to_string());
        }
        self.price_exists(entry as f64 + towards.sign() as f64 * (distance * unit).round())
    }

    fn units(&self, size: Size, risk: Option<i64>) -> Result<i64, String> {
        let symbol = self.terms.symbol;
        let units = match size {
            Size::Lots(lots) => whole(lots * symbol.lot as f64)?,
            Size::Units(units) => whole(units)?,
            Size::Risk(money) => self.risk_units(money, risk)?,
            Size::RiskPercent(percent) if percent > 0.0 && percent <= 100.0 => {
                // Adding up hundreds of profits leaves fractions behind that no account has.
                self.risk_units((self.balance * 1e8).round() / 1e8 * percent / 100.0, risk)?
            }
            Size::RiskPercent(_) => return Err("The risk must be more than 0% and at most 100%.".to_string()),
        };
        if units > MOST_LOTS * symbol.lot {
            return Err(format!("That is more than {MOST_LOTS} lots."));
        }
        Ok(units)
    }

    /// Rounded down to 0.01 lot, so the real risk is never more than asked.
    fn risk_units(&self, money: f64, distance: Option<i64>) -> Result<i64, String> {
        let distance = distance.ok_or("A size by risk needs a stop loss.")?;
        if distance == 0 {
            return Err("The stop loss can't be at the entry.".to_string());
        }
        if money.is_nan() || money <= 0.0 {
            return Err("The money at risk must be more than 0.".to_string());
        }
        let symbol = self.terms.symbol;
        let step = symbol.lot / STEPS;
        let least = self.terms.money(distance, step);
        // A computer's fractions are off in their 16th digit, which could turn exactly 0.50 lots into 0.49. So only
        // that digit may be off: anything more really is less money.
        let steps = (money.min(1e12) * (1.0 + 1e-15) / least).floor() as i64;
        if steps == 0 {
            return Err(format!("The smallest size, 0.01 lots, already risks ${least:.2} with that stop loss."));
        }
        Ok(steps * step)
    }
}

fn whole(units: f64) -> Result<i64, String> {
    let near = units.round();
    // Also catches what isn't a number at all.
    if near >= 1.0 && (units - near).abs() < 1e-6 && near < 1e15 {
        Ok(near as i64)
    } else {
        Err("The size must be at least 1 unit, and a whole number of units.".to_string())
    }
}
