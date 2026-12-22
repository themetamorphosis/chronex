//! The 10 fill rules of SPEC.md 5.1, each for long and short, on small made-up candles.
//!
//! Unless a test says otherwise it is EUR/USD with a spread of 1 pip (10 points): the ask is always the bid + 10.
//! 1 lot is 100,000 euros, so 1 point (0.00001) is $1. `bid(...)` is open, high, low, close.

use tv_core::{Minute, Symbol};
use tv_sim::{Account, Action, Pending, Side, Terms, Trade, What, play};
use {Pending::*, Side::*};

const LOT: i64 = 100_000;
const START: u32 = 1_707_917_400;

fn terms() -> Terms {
    Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 10_000.0, commission: 0.0, slippage: 0 }
}

/// Minutes from START on, given by their bid.
fn bid(list: &[[i32; 4]]) -> Vec<Minute> {
    let minute = |(i, bid): (usize, &[i32; 4])| Minute {
        time: START + i as u32 * 60,
        bid: *bid,
        ask: bid.map(|p| p + 10),
        volume: 1,
    };
    list.iter().enumerate().map(minute).collect()
}

/// The clock after `n` minutes.
fn after(n: u32) -> u32 {
    START + n * 60
}

/// Everything until the end of the minutes.
fn run(terms: Terms, minutes: &[Minute], actions: &[(u32, Action)]) -> Account {
    play(&terms, minutes, actions, after(minutes.len() as u32)).unwrap()
}

fn market(side: Side, stop: Option<i64>, target: Option<i64>) -> Action {
    Action::Market { side, units: LOT, stop, target }
}

fn order(side: Side, kind: Pending, price: i64, stop: Option<i64>, target: Option<i64>) -> Action {
    Action::Place { side, kind, price, units: LOT, stop, target }
}

fn only(account: &Account) -> &Trade {
    assert_eq!((account.trades.len(), account.positions.len(), account.orders.len()), (1, 0, 0), "{account:?}");
    &account.trades[0]
}

/// Entry, exit, profit, why, unclear.
fn summary(account: &Account) -> (i64, i64, f64, What, bool) {
    let t = only(account);
    (t.entry, t.exit, t.profit, t.why, t.unclear)
}

const FLAT: [i32; 4] = [110000; 4];

#[test]
fn rule_1_long_buys_at_the_ask_and_closes_at_the_bid() {
    let minutes = bid(&[FLAT, [110000, 110050, 110000, 110050]]);
    // In at the ask 1.10010, out at the bid 1.10050: 40 points = $40.
    let a =
        run(terms(), &minutes, &[(after(1), market(Buy, None, None)), (after(2), Action::Close { id: 1, units: LOT })]);
    assert_eq!(summary(&a), (110010, 110050, 40.0, What::Closed, false));
    // Right after buying, the loss is the spread: 10 points = $10.
    let a = play(&terms(), &minutes, &[(after(1), market(Buy, None, None))], after(1)).unwrap();
    assert_eq!((a.balance, a.equity()), (10_000.0, 9_990.0));
}

#[test]
fn rule_1_short_sells_at_the_bid_and_closes_at_the_ask() {
    let minutes = bid(&[FLAT, [110000, 110000, 109950, 109950]]);
    // In at the bid 1.10000, out at the ask 1.09960: 40 points = $40.
    let a = run(
        terms(),
        &minutes,
        &[(after(1), market(Sell, None, None)), (after(2), Action::Close { id: 1, units: LOT })],
    );
    assert_eq!(summary(&a), (110000, 109960, 40.0, What::Closed, false));
    let a = play(&terms(), &minutes, &[(after(1), market(Sell, None, None))], after(1)).unwrap();
    assert_eq!((a.balance, a.equity()), (10_000.0, 9_990.0));
}

#[test]
fn rule_2_long_each_minute_is_checked_in_order_on_its_own_side() {
    // Target 1.10100 is only reached by the ask in minute 2 (bid high 1.10095), by the bid in minute 3.
    // The stop at 1.09900 comes later, in minute 4, and must not count any more.
    let minutes = bid(&[
        FLAT,
        [110000, 110095, 110000, 110090],
        [110090, 110100, 110080, 110080],
        [110080, 110080, 109800, 109800],
    ]);
    let a = run(terms(), &minutes, &[(after(1), market(Buy, Some(109900), Some(110100)))]);
    // In at 1.10010, out at 1.10100: $90.
    assert_eq!(summary(&a), (110010, 110100, 90.0, What::Target, false));
    assert_eq!(only(&a).closed, after(3));
}

#[test]
fn rule_2_short_each_minute_is_checked_in_order_on_its_own_side() {
    // Target 1.09900 is only reached by the bid in minute 2 (ask low 1.09905), by the ask in minute 3.
    let minutes = bid(&[
        FLAT,
        [110000, 110000, 109895, 109900],
        [109900, 109910, 109890, 109900],
        [109900, 110200, 109900, 110200],
    ]);
    let a = run(terms(), &minutes, &[(after(1), market(Sell, Some(110100), Some(109900)))]);
    // In at 1.10000, out at 1.09900: $100.
    assert_eq!(summary(&a), (110000, 109900, 100.0, What::Target, false));
    assert_eq!(only(&a).closed, after(3));
}

#[test]
fn rule_3_long_market_fills_at_the_last_ask_plus_slippage() {
    let terms = Terms { slippage: 5, ..terms() };
    let minutes = bid(&[[110000, 110300, 109900, 110200], [110400; 4]]);
    // The last visible minute closes at the ask 1.10210; 0.5 pip worse is 1.10215. The next minute's 1.10410 is unseen.
    // Out at the bid 1.10400, 0.5 pip worse is 1.10395: 180 points.
    let a =
        run(terms, &minutes, &[(after(1), market(Buy, None, None)), (after(2), Action::Close { id: 1, units: LOT })]);
    assert_eq!(summary(&a), (110215, 110395, 180.0, What::Closed, false));
    assert_eq!(only(&a).opened, after(1));
}

#[test]
fn rule_3_short_market_fills_at_the_last_bid_minus_slippage() {
    let terms = Terms { slippage: 5, ..terms() };
    let minutes = bid(&[[110000, 110300, 109900, 110200], [110000; 4]]);
    // In at the bid 1.10200, 0.5 pip worse is 1.10195. Out at the ask 1.10010, 0.5 pip worse is 1.10015: 180 points.
    let a =
        run(terms, &minutes, &[(after(1), market(Sell, None, None)), (after(2), Action::Close { id: 1, units: LOT })]);
    assert_eq!(summary(&a), (110195, 110015, 180.0, What::Closed, false));
}

#[test]
fn rule_4_long_nothing_fills_on_minutes_before_the_order_or_change() {
    // Minute 1 already went down to 1.09800 and up to 1.10300. None of that counts for orders placed after it.
    let wild = [110000, 110300, 109800, 110000];
    let quiet = [110000, 110005, 109995, 110000];
    let orders = [
        (after(1), order(Buy, Limit, 109900, None, None)),
        (after(1), order(Buy, Stop, 110200, None, None)),
        (after(1), market(Buy, Some(109900), Some(110200))),
    ];
    let a = run(terms(), &bid(&[wild, quiet]), &orders);
    assert_eq!((a.orders.len(), a.positions.len(), a.trades.len()), (2, 1, 0));
    // Minute 2 falls to 1.09950. The stop loss moves to 1.09960 only after it, so it waits for minute 4.
    let minutes = bid(&[FLAT, [110000, 110000, 109950, 110000], quiet, [110000, 110000, 109960, 110000]]);
    let change = Action::Change { id: 1, price: None, stop: Some(109960), target: None };
    let a = run(terms(), &minutes, &[(after(1), market(Buy, None, None)), (after(2), change)]);
    // In at 1.10010, out at 1.09960: -$50.
    assert_eq!(summary(&a), (110010, 109960, -50.0, What::StopLoss, false));
    assert_eq!(only(&a).closed, after(4));
}

#[test]
fn rule_4_short_nothing_fills_on_minutes_before_the_order_or_change() {
    let wild = [110000, 110300, 109800, 110000];
    let quiet = [110000, 110005, 109995, 110000];
    let orders = [
        (after(1), order(Sell, Limit, 110200, None, None)),
        (after(1), order(Sell, Stop, 109900, None, None)),
        (after(1), market(Sell, Some(110200), Some(109900))),
    ];
    let a = run(terms(), &bid(&[wild, quiet]), &orders);
    assert_eq!((a.orders.len(), a.positions.len(), a.trades.len()), (2, 1, 0));
    // The ask reached 1.10060 in minute 2. The stop loss moves to 1.10050 after it, and is hit in minute 4.
    let minutes = bid(&[FLAT, [110000, 110050, 110000, 110000], quiet, [110000, 110040, 110000, 110000]]);
    let change = Action::Change { id: 1, price: None, stop: Some(110050), target: None };
    let a = run(terms(), &minutes, &[(after(1), market(Sell, None, None)), (after(2), change)]);
    // In at 1.10000, out at 1.10050: -$50.
    assert_eq!(summary(&a), (110000, 110050, -50.0, What::StopLoss, false));
    assert_eq!(only(&a).closed, after(4));
}

#[test]
fn rule_5_long_limit_and_target_fill_at_their_price_or_a_better_open() {
    let slip = Terms { slippage: 5, ..terms() };
    let act = [(after(1), order(Buy, Limit, 109900, None, Some(110100)))];
    // Touched during the minute: the ask falls to exactly 1.09900. Then the bid rises to exactly 1.10100. $200.
    // Slippage doesn't touch limits and targets.
    let a = run(slip, &bid(&[FLAT, [110000, 110000, 109890, 109950], [109950, 110100, 109950, 110000]]), &act);
    assert_eq!(summary(&a), (109900, 110100, 200.0, What::Target, false));
    // Gaps: the ask opens at 1.09810, 90 better. Then the bid opens at 1.10250, 150 better. 440 points.
    let a = run(slip, &bid(&[FLAT, [109800; 4], [110250; 4]]), &act);
    assert_eq!(summary(&a), (109810, 110250, 440.0, What::Target, false));
    // One point short: the ask low is 1.09901.
    let a = run(slip, &bid(&[FLAT, [110000, 110000, 109891, 110000]]), &act);
    assert_eq!((a.orders.len(), a.fills.len()), (1, 0));
}

#[test]
fn rule_5_short_limit_and_target_fill_at_their_price_or_a_better_open() {
    let slip = Terms { slippage: 5, ..terms() };
    let act = [(after(1), order(Sell, Limit, 110100, None, Some(109900)))];
    // The bid rises to exactly 1.10100. Then the ask falls to exactly 1.09900. $200.
    let a = run(slip, &bid(&[FLAT, [110000, 110100, 110000, 110050], [110050, 110050, 109890, 110000]]), &act);
    assert_eq!(summary(&a), (110100, 109900, 200.0, What::Target, false));
    // Gaps: the bid opens at 1.10200, 100 better. Then the ask opens at 1.09760, 140 better. 440 points.
    let a = run(slip, &bid(&[FLAT, [110200; 4], [109750; 4]]), &act);
    assert_eq!(summary(&a), (110200, 109760, 440.0, What::Target, false));
    let a = run(slip, &bid(&[FLAT, [110000, 110099, 110000, 110000]]), &act);
    assert_eq!((a.orders.len(), a.fills.len()), (1, 0));
}

#[test]
fn rule_6_long_stop_and_stop_loss_fill_at_their_price_or_a_worse_open_plus_slippage() {
    let slip = Terms { slippage: 5, ..terms() };
    let act = [(after(1), order(Buy, Stop, 110100, Some(109900), None))];
    // The ask rises to exactly 1.10100, filled 0.5 pip worse at 1.10105. The bid falls to exactly 1.09900, filled at
    // 1.09895: -210 points.
    let a = run(slip, &bid(&[FLAT, [110000, 110090, 110000, 110050], [110050, 110050, 109900, 110000]]), &act);
    assert_eq!(summary(&a), (110105, 109895, -210.0, What::StopLoss, false));
    // Gaps: the ask opens at 1.10310, filled at 1.10315. The bid opens at 1.09700, filled at 1.09695: -620 points.
    let a = run(slip, &bid(&[FLAT, [110300; 4], [109700; 4]]), &act);
    assert_eq!(summary(&a), (110315, 109695, -620.0, What::StopLoss, false));
}

#[test]
fn rule_6_short_stop_and_stop_loss_fill_at_their_price_or_a_worse_open_plus_slippage() {
    let slip = Terms { slippage: 5, ..terms() };
    let act = [(after(1), order(Sell, Stop, 109900, Some(110100), None))];
    // The bid falls to exactly 1.09900, filled at 1.09895. The ask rises to exactly 1.10100, filled at 1.10105: -210.
    let a = run(slip, &bid(&[FLAT, [110000, 110000, 109900, 109950], [109950, 110090, 109950, 110000]]), &act);
    assert_eq!(summary(&a), (109895, 110105, -210.0, What::StopLoss, false));
    // Gaps: the bid opens at 1.09700, filled at 1.09695. The ask opens at 1.10310, filled at 1.10315: -620 points.
    let a = run(slip, &bid(&[FLAT, [109700; 4], [110300; 4]]), &act);
    assert_eq!(summary(&a), (109695, 110315, -620.0, What::StopLoss, false));
}

#[test]
fn rule_7_long_stop_loss_and_target_in_one_minute_is_the_stop_loss() {
    // Low 1.09900 and high 1.10100 in the same minute. Out at 1.09900 from 1.10010: -$110, unclear.
    let minutes = bid(&[FLAT, [110000, 110100, 109900, 110000]]);
    let a = run(terms(), &minutes, &[(after(1), market(Buy, Some(109900), Some(110100)))]);
    assert_eq!(summary(&a), (110010, 109900, -110.0, What::StopLoss, true));
}

#[test]
fn rule_7_short_stop_loss_and_target_in_one_minute_is_the_stop_loss() {
    // The ask goes from 1.09900 to 1.10100. Out at 1.10100 from 1.10000: -$100, unclear.
    let minutes = bid(&[FLAT, [110000, 110090, 109890, 110000]]);
    let a = run(terms(), &minutes, &[(after(1), market(Sell, Some(110100), Some(109900)))]);
    assert_eq!(summary(&a), (110000, 110100, -100.0, What::StopLoss, true));
}

#[test]
fn rule_8_long_filled_and_stopped_in_the_same_minute() {
    // The limit at 1.09900 and its stop loss at 1.09850 are both touched: -$50, unclear.
    let act = [(after(1), order(Buy, Limit, 109900, Some(109850), Some(109950)))];
    let a = run(terms(), &bid(&[FLAT, [110000, 110000, 109850, 109900]]), &act);
    assert_eq!(summary(&a), (109900, 109850, -50.0, What::StopLoss, true));
    // The market opens below both: ask 1.09710, bid 1.09700. Bought and stopped out at the open: -$10, the spread.
    // At 1.09850 the stop loss would even make money.
    let a = run(terms(), &bid(&[FLAT, [109700; 4]]), &act);
    assert_eq!(summary(&a), (109710, 109700, -10.0, What::StopLoss, true));
    // A buy stop at 1.10100 with the stop loss at 1.10000. The minute opens at 1.09900, below the stop loss, but the
    // position only exists once the ask is at 1.10100. So it's out at 1.10000, not at the open: -$100.
    let act = [(after(1), order(Buy, Stop, 110100, Some(110000), None))];
    let a = run(terms(), &bid(&[FLAT, [109900, 110200, 109900, 110150]]), &act);
    assert_eq!(summary(&a), (110100, 110000, -100.0, What::StopLoss, true));
    // A stop loss closer than the spread: bought at 1.10100 while the bid is 1.10090, already below 1.10095. -$10.
    let act = [(after(1), order(Buy, Stop, 110100, Some(110095), None))];
    let a = run(terms(), &bid(&[FLAT, [110000, 110092, 110000, 110050]]), &act);
    assert_eq!(summary(&a), (110100, 110090, -10.0, What::StopLoss, true));
    // The target 1.09950 is passed in the minute of the fill, which doesn't count. The next minute opens at 1.09990,
    // better than the target: 90 points.
    let act = [(after(1), order(Buy, Limit, 109900, Some(109800), Some(109950)))];
    let minutes = bid(&[FLAT, [110000, 110000, 109890, 109990], [109990; 4]]);
    let a = play(&terms(), &minutes, &act, after(2)).unwrap();
    assert_eq!((a.positions.len(), a.trades.len()), (1, 0));
    assert_eq!(summary(&run(terms(), &minutes, &act)), (109900, 109990, 90.0, What::Target, false));
}

#[test]
fn rule_8_short_filled_and_stopped_in_the_same_minute() {
    // The bid reaches the limit at 1.10100, the ask the stop loss at 1.10150: -$50, unclear.
    let act = [(after(1), order(Sell, Limit, 110100, Some(110150), Some(110050)))];
    let a = run(terms(), &bid(&[FLAT, [110000, 110140, 110000, 110100]]), &act);
    assert_eq!(summary(&a), (110100, 110150, -50.0, What::StopLoss, true));
    // Opens above both: sold at the bid 1.10300, stopped out at the ask 1.10310: -$10.
    let a = run(terms(), &bid(&[FLAT, [110300; 4]]), &act);
    assert_eq!(summary(&a), (110300, 110310, -10.0, What::StopLoss, true));
    // A sell stop at 1.09900 with the stop loss at 1.10000, in a minute that opens at 1.10100: out at 1.10000, -$100.
    let act = [(after(1), order(Sell, Stop, 109900, Some(110000), None))];
    let a = run(terms(), &bid(&[FLAT, [110100, 110100, 109800, 109850]]), &act);
    assert_eq!(summary(&a), (109900, 110000, -100.0, What::StopLoss, true));
    // A stop loss closer than the spread: sold at 1.09900 while the ask is 1.09910, already above 1.09905. -$10.
    let act = [(after(1), order(Sell, Stop, 109900, Some(109905), None))];
    let a = run(terms(), &bid(&[FLAT, [110000, 110000, 109898, 109950]]), &act);
    assert_eq!(summary(&a), (109900, 109910, -10.0, What::StopLoss, true));
    // The target 1.10050 is passed in the minute of the fill. The next minute's ask opens at 1.10010: 90 points.
    let act = [(after(1), order(Sell, Limit, 110100, Some(110200), Some(110050)))];
    let minutes = bid(&[FLAT, [110000, 110100, 110000, 110000], [110000; 4]]);
    let a = play(&terms(), &minutes, &act, after(2)).unwrap();
    assert_eq!((a.positions.len(), a.trades.len()), (1, 0));
    assert_eq!(summary(&run(terms(), &minutes, &act)), (110100, 110010, 90.0, What::Target, false));
}

/// Two minutes as they really were, with a spread that changes inside the minute. The stop loss is touched in both, and
/// the other side was already past it when the order filled, counted with the spread at the open.
#[test]
fn rule_8_long_past_the_stop_loss_already_when_it_fills() {
    // EUR/USD, 18 January 2024, 22:08. The ask opens at 1.08771 and falls to the limit 1.08752. 23 points lower is the
    // bid, 1.08729, past the stop loss 1.08742. Out there: -$23.
    let real = Minute {
        time: START + 60,
        bid: [108748, 108752, 108725, 108725],
        ask: [108771, 108782, 108752, 108752],
        volume: 1,
    };
    let before = Minute { time: START, bid: [108747; 4], ask: [108771; 4], volume: 1 };
    let act = [(after(1), order(Buy, Limit, 108752, Some(108742), None))];
    assert_eq!(summary(&run(terms(), &[before, real], &act)), (108752, 108729, -23.0, What::StopLoss, true));
}

#[test]
fn rule_8_short_past_the_stop_loss_already_when_it_fills() {
    // EUR/USD, 2 January 2024, 22:00. The bid opens at 1.09396 and rises to the limit 1.09422. The ask is 47 points
    // higher, 1.09469, past the stop loss 1.09444. Out there: -$47.
    let real = Minute {
        time: START + 60,
        bid: [109396, 109422, 109375, 109413],
        ask: [109443, 109474, 109439, 109474],
        volume: 1,
    };
    let before = Minute { time: START, bid: [109390; 4], ask: [109430; 4], volume: 1 };
    let act = [(after(1), order(Sell, Limit, 109422, Some(109444), None))];
    assert_eq!(summary(&run(terms(), &[before, real], &act)), (109422, 109469, -47.0, What::StopLoss, true));
}

/// 0.5 lots of gold is 50 ounces. A gold point is $0.001.
fn gold(side: Side) -> f64 {
    let symbol = Symbol::find("XAU_USD").unwrap();
    let minute = |i: u32, bid: i32| Minute { time: START + i * 60, bid: [bid; 4], ask: [bid + 300; 4], volume: 1 };
    let minutes = [minute(0, 2_000_000), minute(1, 2_010_000)];
    let actions = [
        (after(1), Action::Market { side, units: 50, stop: None, target: None }),
        (after(2), Action::Close { id: 1, units: 50 }),
    ];
    only(&run(Terms { symbol, ..terms() }, &minutes, &actions)).profit
}

#[test]
fn rule_9_long_money_is_price_difference_times_units() {
    // Gold: in at the ask 2000.30, out at the bid 2010.00: $9.70 x 50 ounces = $485.
    assert_eq!(gold(Buy), 485.0);
    // Euro: 1.10010 to 1.10110 is 0.00100. x 30,000 euros = $30.
    let minutes = bid(&[FLAT, [110110; 4]]);
    let act = [
        (after(1), Action::Market { side: Buy, units: 30_000, stop: None, target: None }),
        (after(2), Action::Close { id: 1, units: 30_000 }),
    ];
    assert_eq!(only(&run(terms(), &minutes, &act)).profit, 30.0);
}

#[test]
fn rule_9_short_money_is_price_difference_times_units() {
    // Gold: in at the bid 2000.00, out at the ask 2010.30: -$10.30 x 50 ounces = -$515.
    assert_eq!(gold(Sell), -515.0);
    // Euro: 1.10000 to 1.09900 is 0.00100. x 30,000 euros = $30.
    let minutes = bid(&[FLAT, [109890; 4]]);
    let act = [
        (after(1), Action::Market { side: Sell, units: 30_000, stop: None, target: None }),
        (after(2), Action::Close { id: 1, units: 30_000 }),
    ];
    assert_eq!(only(&run(terms(), &minutes, &act)).profit, 30.0);
}

/// $7 a lot, 2 lots, price up 100 points on the side that closes. Half is closed first, then the rest.
fn commission(side: Side, close: i32) {
    let terms = Terms { commission: 7.0, ..terms() };
    let minutes = bid(&[FLAT, [close; 4]]);
    let open = (after(1), Action::Market { side, units: 2 * LOT, stop: None, target: None });
    let part = (after(2), Action::Close { id: 1, units: LOT });
    // On entry half of 2 x $7 is paid, $7, and the spread is $20. The balance only changes when something closes.
    let a = play(&terms, &minutes, std::slice::from_ref(&open), after(1)).unwrap();
    assert_eq!((a.balance, a.equity()), (10_000.0, 9_973.0));
    // Each lot makes 100 points = $100, less $7: $93. Never $86, never $7 twice.
    let a = run(terms, &minutes, &[open.clone(), part.clone()]);
    assert_eq!((a.balance, a.trades[0].commission, a.trades[0].profit), (10_093.0, 7.0, 93.0));
    // The open lot has made $100 and paid $3.50.
    assert_eq!(a.equity(), 10_189.5);
    let a = run(terms, &minutes, &[open, part.clone(), part]);
    assert_eq!((a.balance, a.equity(), a.trades.len()), (10_186.0, 10_186.0, 2));
}

#[test]
fn rule_10_long_commission_is_half_on_entry_and_half_on_exit() {
    // In at the ask 1.10010, out at the bid 1.10110.
    commission(Buy, 110110);
}

#[test]
fn rule_10_short_commission_is_half_on_entry_and_half_on_exit() {
    // In at the bid 1.10000, out at the ask 1.09900.
    commission(Sell, 109890);
}

/// The clock only stands where a minute ends. Halfway through one, the rest of it can't be told apart from the start.
#[test]
fn nothing_can_be_done_halfway_through_a_minute() {
    let minutes = bid(&[FLAT, [110000, 110000, 109800, 109900], FLAT]);
    let act = |time| [(time, order(Buy, Limit, 109900, None, None))];
    let refused = play(&terms(), &minutes, &act(after(1) + 30), after(3)).unwrap_err();
    assert!(refused.contains("whole minute"), "{refused}");
    // Placed at the start of the minute it fills in it, placed at its end it doesn't.
    assert_eq!(play(&terms(), &minutes, &act(after(1)), after(3)).unwrap().fills[0].time, after(2));
    assert_eq!(play(&terms(), &minutes, &act(after(2)), after(3)).unwrap().fills, []);
}
