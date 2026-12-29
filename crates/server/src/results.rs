//! The results calls: what the browser asks, and statistics and trades as JSON or CSV. The sums are in `tv_sim`.

use std::collections::HashMap;

use chrono::{DateTime, NaiveTime};
use chrono_tz::Tz;
use serde_json::{Value, json};
use tv_sim::{Account, Closed, Session, Side, Statistics, What, session_at};

use crate::{api::known_only, sessions::pip_points};

/// What the user wrote about a trade.
#[derive(Default)]
pub struct Note {
    pub text: String,
    pub tags: Vec<String>,
}

pub type Notes = HashMap<u32, Note>;

/// On whose clock the trades are grouped and listed.
pub struct Asked {
    zone: Tz,
    starts: Vec<(Session, NaiveTime)>,
}

impl Asked {
    pub fn read(query: &HashMap<String, String>) -> Result<Asked, String> {
        const SESSIONS: [&str; 3] = ["asia", "london", "new_york"];
        known_only(query.keys(), &[&["zone", "revision", "snapshot"], &SESSIONS[..]].concat())?;
        let zone = match query.get("zone") {
            Some(name) => name.parse().map_err(|_| format!("Unknown timezone \"{name}\"."))?,
            None => Tz::UTC,
        };
        let start = |name: &str| {
            let session: Session = name.parse()?;
            let Some(text) = query.get(name) else { return Ok((session, session.usual_start())) };
            let at = NaiveTime::parse_from_str(text, "%H:%M");
            Ok((session, at.map_err(|_| format!("\"{name}\" must be a time like 08:00, not \"{text}\"."))?))
        };
        Ok(Asked { zone, starts: SESSIONS.into_iter().map(start).collect::<Result<_, String>>()? })
    }
}

/// Without empty ones, and each only once.
pub fn tags(value: &Value) -> Result<Vec<String>, String> {
    let wrong = || format!("\"tags\" must be a list of texts, not {value}.");
    let mut tags: Vec<String> = vec![];
    for tag in value.as_array().ok_or_else(wrong)? {
        let tag = tag.as_str().ok_or_else(wrong)?.trim();
        if !tag.is_empty() && !tags.iter().any(|t| t == tag) {
            tags.push(tag.to_string());
        }
    }
    Ok(tags)
}

fn statistics(s: &Statistics) -> Value {
    json!({
        "trades": s.trades, "wins": s.wins, "losses": s.losses, "net": s.net, "win_rate": s.win_rate,
        "profit_factor": s.profit_factor, "average_r": s.average_r, "expectancy": s.expectancy,
        "largest_win": s.largest_win, "largest_loss": s.largest_loss, "winning_run": s.winning_run,
        "losing_run": s.losing_run, "average_time": s.average_time,
    })
}

fn price(account: &Account, points: f64) -> f64 {
    points / 10f64.powi(account.terms.symbol.decimals as i32)
}

fn lots(account: &Account, units: i64) -> f64 {
    units as f64 / account.terms.symbol.lot as f64
}

fn pips(account: &Account, t: &Closed) -> f64 {
    (t.exit - t.entry as f64) * t.side.sign() as f64 / pip_points(&account.terms.symbol)
}

/// What the trade could have brought at its best (0) or worst (1) moment, in dollars and in R.
fn reached(t: &Closed, which: usize) -> Value {
    let profit = t.reached[which];
    // The same risk that `r` was counted in.
    json!({ "profit": profit, "r": t.risk.map(|risk| profit / risk) })
}

/// Rates and percentages are parts of 1. What can't be worked out is null.
/// `openings` are of all trades, see there.
pub fn json(account: &Account, start: u32, notes: &Notes, openings: &[i64], asked: &Asked) -> Value {
    let trades = tv_sim::closed(account);
    let all = tv_sim::statistics(&trades);
    // Unlike the statistics, these count open trades too.
    let drawdown = (!account.marks.is_empty()).then_some(account.falls.worst);
    let tags = notes.iter().map(|(id, note)| (*id, note.tags.clone())).collect();
    let splits = tv_sim::splits(&trades, asked.zone, &asked.starts, &tags).into_iter().map(|(name, groups)| {
        let groups = groups.iter().map(|(name, s)| json!({ "name": name, "statistics": statistics(s) }));
        json!({ "name": name, "groups": groups.collect::<Value>() })
    });
    let none = Note::default();
    let list = trades.iter().map(|t| {
        let note = notes.get(&t.id).unwrap_or(&none);
        json!({
            "id": t.id, "opening": openings.get(t.id as usize - 1), "side": t.side, "lots": lots(account, t.units), "open_lots": lots(account, t.open),
            "opened": t.opened, "entry": price(account, t.entry as f64),
            "closed": t.closed, "exit": price(account, t.exit), "why": t.why,
            "first_stop": t.first_stop.map(|stop| price(account, stop as f64)), "target": t.target.map(|target| price(account, target as f64)),
            "best": reached(t, 0), "worst": reached(t, 1),
            "session": session_at(t.opened, &asked.starts).map(|s| s.name()),
            "profit": t.profit, "pips": pips(account, t), "r": t.r, "unclear": t.unclear,
            "note": note.text, "tags": note.tags,
        })
    });
    json!({
        "statistics": statistics(&all),
        "return": all.net / account.terms.balance,
        "drawdown": drawdown.map(|(money, _)| money),
        "drawdown_part": drawdown.map(|(_, part)| part),
        "curve": tv_sim::curve(account, start),
        "equity": tv_sim::equity(account, start),
        "splits": splits.collect::<Value>(),
        "trades": list.collect::<Value>(),
    })
}

/// Oldest first. Times are on the user's clock, and the first line says which.
pub fn csv(account: &Account, notes: &Notes, asked: &Asked) -> String {
    let decimals = account.terms.symbol.decimals as usize;
    let time = |time: u32| {
        let time = DateTime::from_timestamp(time as i64, 0).unwrap_or_default().with_timezone(&asked.zone);
        time.format("%Y-%m-%d %H:%M").to_string()
    };
    let zone = zone_name(asked.zone);
    let mut text = format!(
        "Trade,Symbol,Side,Lots,Opened ({zone}),Entry,First stop loss,Closed ({zone}),Exit,Closed by,Commission,Profit,\
         Pips,R,Unclear,Tags,Note\r\n"
    );
    let none = Note::default();
    for t in tv_sim::closed(account) {
        let note = notes.get(&t.id).unwrap_or(&none);
        let cells = [
            t.id.to_string(),
            account.terms.symbol.name.to_string(),
            if t.side == Side::Buy { "Long" } else { "Short" }.to_string(),
            lots(account, t.units).to_string(),
            time(t.opened),
            account.terms.show(t.entry),
            t.first_stop.map_or(String::new(), |stop| account.terms.show(stop)),
            time(t.closed),
            exact(price(account, t.exit), decimals),
            match t.why {
                What::StopLoss => "Stop loss",
                What::Target => "Target",
                _ => "You",
            }
            .to_string(),
            exact(t.commission, 2),
            exact(t.profit, 2),
            format!("{:.1}", pips(account, &t)),
            t.r.map_or(String::new(), |r| format!("{r:.2}")),
            if t.unclear { "yes" } else { "" }.to_string(),
            spreadsheet(note.tags.join("; ")),
            spreadsheet(note.text.clone()),
        ];
        text += &cells.map(cell).join(",");
        text += "\r\n";
    }
    text
}

/// With as many decimals as it takes, but at least `least`: hundred trades of $0.004 are $0.40 and not nothing.
/// What a computer's fractions leave behind is in later decimals.
fn exact(value: f64, least: usize) -> String {
    let mut text = format!("{value:.8}");
    while text.ends_with('0') && text.len() - text.find('.').unwrap_or(0) - 1 > least {
        text.pop();
    }
    if text.trim_matches(['-', '0', '.']).is_empty() { text.trim_start_matches('-').to_string() } else { text }
}

fn spreadsheet(text: String) -> String {
    let first = text.trim_start_matches(|c: char| c.is_whitespace() || c.is_control() || c == '\u{feff}');
    if first.starts_with(['=', '+', '-', '@', '＝', '＋', '－', '＠']) || text.starts_with(['\t', '\n', '\r']) {
        format!("'{text}")
    } else {
        text
    }
}

fn cell(text: String) -> String {
    if text.contains([',', '"', '\n', '\r']) { format!("\"{}\"", text.replace('"', "\"\"")) } else { text }
}

/// Etc/GMT-6 means UTC+6: those names count the other way round.
fn zone_name(zone: Tz) -> String {
    let name = zone.name();
    match name.strip_prefix("Etc/GMT").and_then(|rest| rest.parse::<i32>().ok()) {
        Some(hours) if hours != 0 => format!("UTC{:+}", -hours),
        _ => name.trim_start_matches("Etc/").to_string(),
    }
}

/// Safe on every system and in a header.
pub fn file_name(name: &str) -> String {
    let good = |c: char| if c.is_ascii_alphanumeric() { c } else { ' ' };
    let words: String = name.chars().map(good).collect();
    let name = words.split_whitespace().collect::<Vec<_>>().join("_");
    if name.is_empty() { "trades".to_string() } else { name }
}
