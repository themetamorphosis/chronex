//! Prices and candles: reading the history files and building timeframes.
//! No network and no web in here.

mod candles;
mod history;
mod indicators;
mod timeframe;
mod timings;

pub use candles::{Candle, Page, candles};
pub use history::{HEADER, Minute, check_order, read, stream, write, write_each, write_part};
pub use indicators::{Checkpoints, Drawn, Study, Values, studies};
pub use timeframe::{Timeframe, market_open};
pub use timings::{Hours, hours, moments};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Symbol {
    /// Used in file names and in server calls.
    pub id: &'static str,
    pub name: &'static str,
    pub decimals: u32,
    pub pip: f64,
    /// Units in one lot: euros, or ounces of gold.
    pub lot: i64,
}

pub const SYMBOLS: [Symbol; 2] = [
    Symbol { id: "EUR_USD", name: "EUR/USD", decimals: 5, pip: 0.0001, lot: 100_000 },
    Symbol { id: "XAU_USD", name: "XAU/USD", decimals: 3, pip: 0.01, lot: 100 },
];

impl Symbol {
    pub fn find(id: &str) -> Option<Symbol> {
        SYMBOLS.into_iter().find(|s| s.id == id)
    }

    pub fn file_name(&self) -> String {
        format!("{}_M1.csv.gz", self.id)
    }

    /// Turns a candle price (bid + ask, in points) into the middle price.
    pub fn middle(&self, bid_plus_ask: i64) -> f64 {
        bid_plus_ask as f64 / (2 * 10i64.pow(self.decimals)) as f64
    }
}
