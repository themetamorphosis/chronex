//! The best and worst price a trade reached, and the target it had: what the report shows of each trade. SPEC.md 5.5.
//! Made-up candles of the bid; the ask is always 10 points higher. 1 lot of EUR/USD, so 1 point is $1.

use tv_core::{Minute, Symbol};
use tv_sim::{Account, Action, Pending, Side, Terms, closed, play};

const LOT: i64 = 100_000;
const START: u32 = 1_707_917_400;

fn run(commission: f64, bids: &[[i32; 4]], actions: &[(u32, Action)]) -> Account {
    let terms = Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 10_000.0, commission, slippage: 0 };
    let minutes: Vec<_> = bids
        .iter()
        .zip(0..)
        .map(|(bid, i)| Minute { time: START + i * 60, bid: *bid, ask: bid.map(|p| p + 10), volume: 1 })
        .collect();
    play(&terms, &minutes, actions, after(bids.len() as u32)).unwrap()
}

fn after(minutes: u32) -> u32 {
    START + minutes * 60
}

fn market(side: Side, stop: Option<i64>, target: Option<i64>) -> Action {
    Action::Market { side, units: LOT, stop, target }
}

const FLAT: [i32; 4] = [110000; 4];

#[test]
fn a_long_counts_the_bid_and_a_short_the_ask() {
    let swing = [110000, 110080, 109940, 110020];
    let actions = |side| [(after(1), market(side, None, None)), (after(2), Action::Close { id: 1, units: LOT })];
    // Bought at the ask, 110010. The bid went to 110080 and 109940.
    let long = run(0.0, &[FLAT, swing], &actions(Side::Buy));
    assert_eq!((long.trades[0].entry, long.trades[0].reached), (110010, [110080, 109940]));
    // Sold at the bid, 110000. The ask went down to 109950 and up to 110090.
    let short = run(0.0, &[FLAT, swing], &actions(Side::Sell));
    assert_eq!((short.trades[0].entry, short.trades[0].reached), (110000, [109950, 110090]));
    assert_eq!(closed(&short)[0].reached, [50.0, -90.0]);
}

#[test]
fn the_minute_of_a_stop_or_target_counts_only_up_to_its_exit() {
    // The minute that hits the stop loss also went to 110300, and nobody knows whether before or after.
    let bids = [FLAT, [110000, 110050, 109990, 110000], [110000, 110300, 109700, 109900]];
    let a = run(0.0, &bids, &[(after(1), market(Side::Buy, Some(109910), Some(110900)))]);
    assert_eq!((a.trades[0].exit, a.trades[0].reached, a.trades[0].target), (109910, [110050, 109910], Some(110900)));
    let a = run(0.0, &bids, &[(after(1), market(Side::Buy, Some(109000), Some(110210)))]);
    assert_eq!((a.trades[0].exit, a.trades[0].reached), (110210, [110210, 109990]));
}

#[test]
fn what_happened_before_the_entry_or_after_the_exit_is_not_in_it() {
    let wild = [110000, 119000, 101000, 110000];
    let actions = [(after(2), market(Side::Buy, None, None)), (after(3), Action::Close { id: 1, units: LOT })];
    let a = run(0.0, &[FLAT, wild, FLAT, wild], &actions);
    assert_eq!(a.trades[0].reached, [110010, 110000]);
    // A limit order that fills in a wild minute: only the minutes after that one are known to come after the entry.
    let limit =
        Action::Place { side: Side::Buy, kind: Pending::Limit, price: 109000, units: LOT, stop: None, target: None };
    let a = run(0.0, &[FLAT, wild, FLAT], &[(after(1), limit), (after(3), Action::Close { id: 1, units: LOT })]);
    assert_eq!((a.trades[0].entry, a.trades[0].reached), (109000, [110000, 109000]));
}

#[test]
fn parts_and_costs_count_like_the_profit_does() {
    let bids = [FLAT, [110000, 110110, 110000, 110110], [110110, 110210, 109960, 110010]];
    let actions = [
        (after(1), market(Side::Buy, Some(109910), None)),
        (after(2), Action::Close { id: 1, units: LOT / 2 }),
        (after(3), Action::Close { id: 1, units: LOT / 2 }),
    ];
    let a = run(6.0, &bids, &actions);
    let trade = &closed(&a)[0];
    // Half at +100 points, half at 0, less $6. All of it at the best moment: +200 points, at the worst -50.
    assert_eq!((trade.profit, trade.reached), (44.0, [194.0, -56.0]));
    assert_eq!((trade.risk, trade.r), (Some(100.0), Some(0.44)));
}
