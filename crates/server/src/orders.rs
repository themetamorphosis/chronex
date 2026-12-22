//! The orders call: reading what the browser asks, and writing the account back. The rules are in `tv_sim`.

use serde_json::{Map, Value, json};
use tv_core::Symbol;
use tv_sim::{Account, Ask, Fill, Level, Pending, Side, Size, What};

use crate::{
    api::known_only,
    sessions::{needed_text, pip_points},
};

type Body = Map<String, Value>;

/// One of:
/// - `{place: "market" | "limit" | "stop", side: "buy" | "sell", price, stop_loss, target}` and one size:
///   `lots`, `units`, `risk` in dollars or `risk_percent` of the balance. A market order has no `price`.
/// - `{change: id, price, stop_loss, target}`: what is left out stays, null takes a stop loss or target away.
/// - `{cancel: id}`, `{reverse: id}`, `{break_even: id}`
/// - `{close: id}`, with `lots` or `units` for a part of it, or `{close: "all"}`
///
/// A stop loss or target is `{price}` or `{pips}`, a target also `{r}`.
pub fn read(body: &Body) -> Result<Ask, String> {
    const WAYS: [&str; 6] = ["place", "change", "cancel", "close", "break_even", "reverse"];
    let ways: Vec<_> = WAYS.into_iter().filter(|way| body.contains_key(*way)).collect();
    let [way] = ways[..] else {
        return Err(format!("Give exactly one of {}.", WAYS.join(", ")));
    };
    let only = |more: &[&str]| known_only(body.keys(), &[&[way], more].concat());
    match way {
        "place" => {
            only(&["side", "price", "lots", "units", "risk", "risk_percent", "stop_loss", "target"])?;
            let side = match needed_text(body, "side")? {
                "buy" => Side::Buy,
                "sell" => Side::Sell,
                other => return Err(format!("\"side\" must be buy or sell, not \"{other}\".")),
            };
            let price = number(body, "price")?;
            let waiting = |kind| Ok(Some((kind, price.ok_or("\"price\" is missing.")?)));
            let at = match needed_text(body, "place")? {
                "market" if price.is_some() => return Err("A market order has no price.".to_string()),
                "market" => None,
                "limit" => waiting(Pending::Limit).map_err(|e: &str| e.to_string())?,
                "stop" => waiting(Pending::Stop).map_err(|e: &str| e.to_string())?,
                other => return Err(format!("\"place\" must be market, limit or stop, not \"{other}\".")),
            };
            let size = size(body, &["lots", "units", "risk", "risk_percent"])?;
            let size = size.ok_or("Give the size as lots, units, risk or risk_percent.")?;
            let (stop, target) = (level(body, "stop_loss")?.flatten(), level(body, "target")?.flatten());
            Ok(Ask::Place { side, at, size, stop, target })
        }
        "change" => {
            only(&["price", "stop_loss", "target"])?;
            let (stop, target) = (level(body, "stop_loss")?, level(body, "target")?);
            Ok(Ask::Change { id: id(body, way)?, price: number(body, "price")?, stop, target })
        }
        "close" if body["close"] == "all" => {
            only(&[])?;
            Ok(Ask::CloseAll)
        }
        "close" => {
            only(&["lots", "units"])?;
            Ok(Ask::Close { id: id(body, way)?, size: size(body, &["lots", "units"])? })
        }
        _ => {
            only(&[])?;
            let id = id(body, way)?;
            Ok(match way {
                "cancel" => Ask::Cancel { id },
                "break_even" => Ask::BreakEven { id },
                _ => Ask::Reverse { id },
            })
        }
    }
}

fn number(body: &Body, name: &str) -> Result<Option<f64>, String> {
    let Some(value) = body.get(name) else { return Ok(None) };
    value.as_f64().map(Some).ok_or_else(|| format!("\"{name}\" must be a number, not {value}."))
}

fn id(body: &Body, name: &str) -> Result<u32, String> {
    let value = &body[name];
    let id = value.as_u64().and_then(|id| u32::try_from(id).ok());
    id.ok_or_else(|| format!("\"{name}\" must be the number of an order or position, not {value}."))
}

fn size(body: &Body, names: &[&str]) -> Result<Option<Size>, String> {
    let given: Vec<_> = names.iter().filter(|name| body.contains_key(**name)).collect();
    let name = match given[..] {
        [] => return Ok(None),
        [name] => *name,
        _ => return Err(format!("Give only one size: {}.", names.join(", "))),
    };
    let make = match name {
        "lots" => Size::Lots,
        "units" => Size::Units,
        "risk" => Size::Risk,
        _ => Size::RiskPercent,
    };
    Ok(number(body, name)?.map(make))
}

/// None if it isn't mentioned, `Some(None)` for null.
fn level(body: &Body, name: &str) -> Result<Option<Option<Level>>, String> {
    let wrong =
        || format!("\"{name}\" must be like {{\"price\": 1.1}}, {{\"pips\": 20}} or, for a target, {{\"r\": 2}}.");
    match body.get(name) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::Object(map)) if map.len() == 1 => {
            let (unit, value) = map.iter().next().ok_or_else(wrong)?;
            let value = value.as_f64().ok_or_else(wrong)?;
            match unit.as_str() {
                "price" => Ok(Some(Some(Level::Price(value)))),
                "pips" => Ok(Some(Some(Level::Pips(value)))),
                "r" => Ok(Some(Some(Level::R(value)))),
                _ => Err(wrong()),
            }
        }
        _ => Err(wrong()),
    }
}

fn price(symbol: &Symbol, points: i64) -> f64 {
    points as f64 / 10f64.powi(symbol.decimals as i32)
}

fn lots(symbol: &Symbol, units: i64) -> f64 {
    units as f64 / symbol.lot as f64
}

/// From `from` to `to`, more than 0 if that is good for `side`.
fn pips(symbol: &Symbol, side: Side, from: i64, to: i64) -> f64 {
    ((to - from) * side.sign()) as f64 / pip_points(symbol)
}

/// The last visible prices. `spread` is in pips.
pub fn quotes(account: &Account) -> Value {
    let symbol = &account.terms.symbol;
    let (bid, ask) = account.bid_ask();
    json!({ "bid": price(symbol, bid), "ask": price(symbol, ask), "spread": pips(symbol, Side::Buy, bid, ask) })
}

/// `risk` is the money between the entry and the stop loss, for a position its first one: that is 1R.
/// `at_stop` and `at_target` are what the trade brings if it closes there. An order's `away` is how many pips the
/// price still has to go, and its outcomes count from where it would really fill, with slippage.
pub fn account(account: &Account) -> Value {
    let symbol = &account.terms.symbol;
    let p = |points: i64| price(symbol, points);
    let risk = |entry: i64, stop: Option<i64>, units| stop.map(|s| account.terms.money((entry - s).abs(), units));
    let r = |profit: f64, risk: Option<f64>| risk.filter(|risk| *risk > 0.0).map(|risk| profit / risk);
    let at = |side, units, entry, exit: Option<i64>, why, risk| {
        exit.map(|exit| {
            let profit = account.outcome(side, units, entry, exit, why);
            json!({ "profit": profit, "pips": pips(symbol, side, entry, exit), "r": r(profit, risk) })
        })
    };
    let (bid, ask) = account.bid_ask();
    let orders = account.orders.iter().map(|o| {
        let (risk, entry) = (risk(o.price, o.stop, o.units), account.entry(o, o.price));
        let now = if o.side == Side::Buy { ask } else { bid };
        json!({
            "id": o.id, "side": o.side, "kind": o.kind, "price": p(o.price), "placed": o.placed,
            "units": o.units, "lots": lots(symbol, o.units),
            "stop_loss": o.stop.map(p), "target": o.target.map(p), "risk": risk,
            "away": pips(symbol, Side::Buy, now, o.price).abs(),
            "at_stop": at(o.side, o.units, entry, o.stop, What::StopLoss, risk),
            "at_target": at(o.side, o.units, entry, o.target, What::Target, risk),
        })
    });
    let positions = account.positions.iter().map(|o| {
        let (risk, profit) = (risk(o.entry, o.first_stop, o.units), account.open_profit(o));
        let now = if o.side == Side::Buy { bid } else { ask };
        json!({
            "id": o.id, "side": o.side, "entry": p(o.entry), "opened": o.opened,
            "units": o.units, "lots": lots(symbol, o.units),
            "stop_loss": o.stop.map(p), "target": o.target.map(p), "risk": risk,
            "profit": profit, "pips": pips(symbol, o.side, o.entry, now), "r": r(profit, risk),
            "at_stop": at(o.side, o.units, o.entry, o.stop, What::StopLoss, risk),
            "at_target": at(o.side, o.units, o.entry, o.target, What::Target, risk),
        })
    });
    json!({
        "balance": account.balance,
        "equity": account.equity(),
        "orders": orders.collect::<Value>(),
        "positions": positions.collect::<Value>(),
    })
}

pub fn fills<'a>(symbol: &Symbol, fills: impl IntoIterator<Item = &'a Fill>) -> Value {
    let one = |f: &Fill| {
        json!({
            "time": f.time, "id": f.id, "what": f.what, "side": f.side, "price": price(symbol, f.price),
            "units": f.units, "lots": lots(symbol, f.units), "profit": f.profit, "unclear": f.unclear,
        })
    };
    fills.into_iter().map(one).collect()
}

/// Why a jump stopped, as a sentence.
pub fn reason(symbol: &Symbol, fill: &Fill) -> String {
    let what = match fill.what {
        What::Market => "Market order",
        What::Limit => "Limit order",
        What::Stop => "Stop order",
        What::Closed => "Position",
        What::StopLoss => "Stop loss of trade",
        What::Target => "Target of trade",
    };
    format!("{what} {} filled at {:.*}.", fill.id, symbol.decimals as usize, price(symbol, fill.price))
}
