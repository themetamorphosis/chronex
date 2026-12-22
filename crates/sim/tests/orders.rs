//! What the order window can ask for, and that random sessions always add up.

use tv_core::{Minute, Symbol};
use tv_sim::{Account, Action, Ask, Level, Pending, Side, Size, Terms, What, play};

const START: u32 = 1_707_917_400;

fn terms(id: &str) -> Terms {
    Terms { symbol: Symbol::find(id).unwrap(), balance: 10_000.0, commission: 0.0, slippage: 0 }
}

/// An account that has seen one minute with this bid and ask.
fn seen(terms: Terms, bid: i32, ask: i32) -> Account {
    let minute = Minute { time: START, bid: [bid; 4], ask: [ask; 4], volume: 1 };
    play(&terms, &[minute], &[], START + 60).unwrap()
}

fn buy(size: Size, stop: Option<Level>, target: Option<Level>) -> Ask {
    Ask::Place { side: Side::Buy, at: None, size, stop, target }
}

fn sell(size: Size, stop: Option<Level>, target: Option<Level>) -> Ask {
    Ask::Place { side: Side::Sell, at: None, size, stop, target }
}

fn units(account: &Account, ask: &Ask) -> Result<i64, String> {
    match account.actions(ask)?[..] {
        [Action::Market { units, .. } | Action::Place { units, .. }] => Ok(units),
        ref other => panic!("{other:?}"),
    }
}

#[test]
fn risk_sizes() {
    let eur = seen(terms("EUR_USD"), 110000, 110010);
    let pips = |n| Some(Level::Pips(n));
    // 20 pips is 0.0020: $100 / 0.0020 = 50,000 euros = 0.50 lots.
    assert_eq!(units(&eur, &buy(Size::Risk(100.0), pips(20.0), None)), Ok(50_000));
    assert_eq!(units(&eur, &sell(Size::Risk(100.0), pips(20.0), None)), Ok(50_000));
    // 1% of $10,000 is the same.
    assert_eq!(units(&eur, &buy(Size::RiskPercent(1.0), pips(20.0), None)), Ok(50_000));
    // From the ask 1.10010 down to 1.09810.
    assert_eq!(units(&eur, &buy(Size::Risk(100.0), Some(Level::Price(1.0981)), None)), Ok(50_000));
    // $100 / 0.0030 = 33,333 euros: down to 0.33 lots. $99.99 for 20 pips is 49,995: down to 0.49 lots.
    assert_eq!(units(&eur, &buy(Size::Risk(100.0), pips(30.0), None)), Ok(33_000));
    assert_eq!(units(&eur, &buy(Size::Risk(99.99), pips(20.0), None)), Ok(49_000));

    // Gold: $100 / $5.00 = 20 ounces = 0.20 lots. $5.00 is 500 pips.
    let gold = seen(terms("XAU_USD"), 2_000_000, 2_000_300);
    assert_eq!(units(&gold, &buy(Size::Risk(100.0), pips(500.0), None)), Ok(20));
    assert_eq!(units(&gold, &sell(Size::Risk(100.0), Some(Level::Price(2005.0)), None)), Ok(20));
    // $100 / $7.00 = 14.28 ounces: down to 0.14 lots.
    assert_eq!(units(&gold, &buy(Size::Risk(100.0), pips(700.0), None)), Ok(14));

    // The smallest size, 1,000 euros, risks $2 with 20 pips.
    assert!(units(&eur, &buy(Size::Risk(1.99), pips(20.0), None)).unwrap_err().contains("$2.00"));
    assert_eq!(units(&eur, &buy(Size::Risk(2.0), pips(20.0), None)), Ok(1_000));
}

/// The balance is a little under $10,000 after losing $0.00004, so 1% is just not enough for 0.50 lots any more.
#[test]
fn a_risk_just_under_a_step_is_rounded_down_too() {
    let mut s = Replay::new(&[[107085; 4], [107091; 4]]);
    s.ask(&buy(Size::Units(1.0), None, None)).unwrap();
    s.now += 60;
    let a = s.ask(&Ask::Close { id: 1, size: None }).unwrap();
    assert!((a.balance - 9_999.999_96).abs() < 1e-9, "{}", a.balance);
    assert_eq!(units(&a, &buy(Size::RiskPercent(1.0), Some(Level::Pips(20.0)), None)), Ok(49_000));
    assert_eq!(units(&a, &buy(Size::Risk(99.999_999_6), Some(Level::Pips(20.0)), None)), Ok(49_000));
    // What a computer makes of an exact amount is still that amount: 0.1 + 0.2 dollars is enough for 0.30.
    assert_eq!(units(&a, &buy(Size::Risk(1000.0 * (0.1 + 0.2)), Some(Level::Pips(20.0)), None)), Ok(150_000));
    assert_eq!(units(&a, &buy(Size::Risk(1000.0 * 0.29), Some(Level::Pips(20.0)), None)), Ok(145_000));
}

/// Every risk from $1 to $500 with every distance: never more than asked, and one step more would be.
#[test]
fn risk_is_rounded_down_and_never_a_step_too_far() {
    for id in ["EUR_USD", "XAU_USD"] {
        let account = seen(terms(id), 2_000_000, 2_000_010);
        let step = account.terms.symbol.lot / 100;
        for risk in 1..=500i64 {
            for pips in [1, 3, 7, 20, 33, 50, 123] {
                let ask = buy(Size::Risk(risk as f64), Some(Level::Pips(pips as f64)), None);
                // Whole numbers only: 1 pip is 10 points, and a dollar is 10^decimals points x units.
                let (lost, most) = (pips * 10, risk * 10i64.pow(account.terms.symbol.decimals));
                match units(&account, &ask) {
                    Ok(n) => assert!(n % step == 0 && n * lost <= most && (n + step) * lost > most, "{risk} {pips}"),
                    Err(_) => assert!(step * lost > most, "{id} {risk} {pips}"),
                }
            }
        }
    }
}

#[test]
fn sizes_in_lots_and_units() {
    let eur = seen(terms("EUR_USD"), 110000, 110010);
    let gold = seen(terms("XAU_USD"), 2_000_000, 2_000_300);
    assert_eq!(units(&eur, &buy(Size::Lots(0.29), None, None)), Ok(29_000));
    assert_eq!(units(&gold, &buy(Size::Lots(0.29), None, None)), Ok(29));
    assert_eq!(units(&eur, &buy(Size::Units(1_234.0), None, None)), Ok(1_234));
    for size in [
        Size::Lots(0.0),
        Size::Lots(-1.0),
        Size::Lots(f64::NAN),
        Size::Lots(0.000_001),
        Size::Lots(10_001.0),
        Size::Lots(1e300),
        Size::Units(0.5),
        Size::Risk(100.0),
        Size::RiskPercent(1.0),
    ] {
        assert!(units(&eur, &buy(size, None, None)).is_err(), "{size:?}");
    }
    for size in [Size::Risk(0.0), Size::Risk(-5.0), Size::Risk(1e300), Size::RiskPercent(0.0), Size::RiskPercent(101.0)]
    {
        assert!(units(&eur, &buy(size, Some(Level::Pips(20.0)), None)).is_err(), "{size:?}");
    }
}

#[test]
fn stop_loss_and_target_in_pips_and_r() {
    let eur = seen(terms("EUR_USD"), 110000, 110010);
    let half = Size::Lots(0.5);
    let (pips, r) = (Some(Level::Pips(20.0)), Some(Level::R(1.5)));
    // Bought at 1.10010: 20 pips down is 1.09810, 1.5 x 20 pips up is 1.10310.
    let expected = Action::Market { side: Side::Buy, units: 50_000, stop: Some(109810), target: Some(110310) };
    assert_eq!(eur.actions(&buy(half, pips, r)).unwrap(), [expected]);
    // Sold at 1.10000: up to 1.10200 and down to 1.09700.
    let expected = Action::Market { side: Side::Sell, units: 50_000, stop: Some(110200), target: Some(109700) };
    assert_eq!(eur.actions(&sell(half, pips, r)).unwrap(), [expected]);
    // A waiting order counts from its own price.
    let ask = Ask::Place { side: Side::Buy, at: Some((Pending::Limit, 1.09)), size: half, stop: pips, target: r };
    let (stop, target) = (Some(108800), Some(109300));
    let expected = Action::Place { side: Side::Buy, kind: Pending::Limit, price: 109000, units: 50_000, stop, target };
    assert_eq!(eur.actions(&ask).unwrap(), [expected]);
    for (stop, target) in [
        (None, r),
        (r, None),
        (Some(Level::Pips(0.0)), None),
        (Some(Level::Pips(-5.0)), None),
        (Some(Level::Pips(f64::INFINITY)), None),
        (Some(Level::Price(-1.0)), None),
        (Some(Level::Pips(20_000.0)), None),
    ] {
        assert!(eur.actions(&buy(half, stop, target)).is_err(), "{stop:?} {target:?}");
    }
}

/// A session on made-up prices, used like the server does it.
struct Replay {
    terms: Terms,
    minutes: Vec<Minute>,
    actions: Vec<(u32, Action)>,
    now: u32,
}

impl Replay {
    fn new(bids: &[[i32; 4]]) -> Replay {
        let minute = |(i, bid): (usize, &[i32; 4])| Minute {
            time: START + i as u32 * 60,
            bid: *bid,
            ask: bid.map(|p| p + 10),
            volume: 1,
        };
        let minutes = bids.iter().enumerate().map(minute).collect();
        Replay { terms: terms("EUR_USD"), minutes, actions: vec![], now: START + 60 }
    }

    fn account(&self) -> Account {
        play(&self.terms, &self.minutes, &self.actions, self.now).unwrap()
    }

    fn ask(&mut self, ask: &Ask) -> Result<Account, String> {
        let mut actions = self.actions.clone();
        actions.extend(self.account().actions(ask)?.into_iter().map(|action| (self.now, action)));
        let account = play(&self.terms, &self.minutes, &actions, self.now)?;
        self.actions = actions;
        Ok(account)
    }

    fn back(&mut self, now: u32) {
        self.now = now;
        self.actions.retain(|(time, _)| *time <= now);
    }
}

#[test]
fn close_break_even_and_reverse() {
    let mut s = Replay::new(&[[110000; 4], [110100; 4]]);
    s.ask(&buy(Size::Lots(1.0), Some(Level::Pips(20.0)), None)).unwrap();
    // Not in profit yet: the entry 1.10010 is above the bid.
    assert!(s.ask(&Ask::BreakEven { id: 1 }).unwrap_err().contains("below the current price"));
    s.now += 60;
    let a = s.ask(&Ask::BreakEven { id: 1 }).unwrap();
    assert_eq!((a.positions[0].stop, a.positions[0].first_stop), (Some(110010), Some(109810)));
    // 1R is still the first 20 pips, so 3R is 1.10010 + 60 pips.
    let far = Ask::Change { id: 1, price: None, stop: None, target: Some(Some(Level::R(3.0))) };
    let a = s.ask(&far).unwrap();
    assert_eq!((a.positions[0].stop, a.positions[0].target), (Some(110010), Some(110610)));
    let a = s.ask(&Ask::Change { id: 1, price: None, stop: Some(None), target: None }).unwrap();
    assert_eq!((a.positions[0].stop, a.positions[0].target), (None, Some(110610)));

    // 0.4 of 1 lot at the bid 1.10100, 90 points above the entry: $36.
    let a = s.ask(&Ask::Close { id: 1, size: Some(Size::Lots(0.4)) }).unwrap();
    assert_eq!((a.balance, a.positions[0].units), (10_036.0, 60_000));
    assert!(s.ask(&Ask::Close { id: 1, size: Some(Size::Lots(0.61)) }).is_err());
    // The other 0.6 closes for $54, and a short of 0.6 opens at the same bid, without the old target.
    let a = s.ask(&Ask::Reverse { id: 1 }).unwrap();
    assert_eq!((a.balance, a.trades.len(), a.positions.len()), (10_090.0, 2, 1));
    let p = &a.positions[0];
    assert_eq!((p.id, p.side, p.units, p.entry, p.target), (2, Side::Sell, 60_000, 110100, None));

    // A sell while long is a trade of its own, and close all closes both but leaves waiting orders.
    s.ask(&buy(Size::Lots(1.0), None, None)).unwrap();
    let at = Some((Pending::Limit, 1.09));
    let a = s.ask(&Ask::Place { side: Side::Buy, at, size: Size::Lots(1.0), stop: None, target: None }).unwrap();
    assert_eq!((a.positions.len(), a.orders.len()), (2, 1));
    let a = s.ask(&Ask::CloseAll).unwrap();
    assert_eq!((a.positions.len(), a.orders.len(), a.trades.len()), (0, 1, 4));
    assert!(s.ask(&Ask::CloseAll).is_err());
    assert!(s.ask(&Ask::Cancel { id: 4 }).unwrap().orders.is_empty());
    for id in [1, 4, 9] {
        for ask in [Ask::Cancel { id }, Ask::Reverse { id }, Ask::BreakEven { id }, Ask::Close { id, size: None }] {
            assert!(s.ask(&ask).is_err(), "{ask:?}");
        }
    }
}

#[test]
fn prices_on_the_wrong_side_are_refused() {
    let mut s = Replay::new(&[[110000; 4]]);
    let one = Size::Lots(1.0);
    let price = |p| Some(Level::Price(p));
    // Bid 1.10000, ask 1.10010.
    for (side, at, stop, target, word) in [
        (Side::Buy, None, price(1.1), None, "stop loss"),
        (Side::Buy, None, None, price(1.1001), "target"),
        (Side::Sell, None, price(1.1001), None, "stop loss"),
        (Side::Sell, None, None, price(1.1), "target"),
        (Side::Buy, Some((Pending::Limit, 1.1001)), None, None, "below"),
        (Side::Buy, Some((Pending::Stop, 1.1001)), None, None, "above"),
        (Side::Sell, Some((Pending::Limit, 1.1)), None, None, "above"),
        (Side::Sell, Some((Pending::Stop, 1.1)), None, None, "below"),
        (Side::Buy, Some((Pending::Limit, 1.09)), price(1.095), None, "stop loss"),
        (Side::Sell, Some((Pending::Limit, 1.11)), None, price(1.115), "target"),
    ] {
        let text = s.ask(&Ask::Place { side, at, size: one, stop, target }).unwrap_err();
        assert!(text.contains(word), "{text}");
    }
    assert!(s.actions.is_empty());
    // Moving a waiting order past its own stop loss is refused too, and changes nothing.
    let at = Some((Pending::Limit, 1.09));
    s.ask(&Ask::Place { side: Side::Buy, at, size: one, stop: price(1.085), target: None }).unwrap();
    assert!(s.ask(&Ask::Change { id: 1, price: Some(1.08), stop: None, target: None }).is_err());
    let a = s.ask(&Ask::Change { id: 1, price: Some(1.088), stop: None, target: None }).unwrap();
    assert_eq!((a.orders[0].price, a.orders[0].stop), (108800, Some(108500)));
}

#[test]
fn going_back_takes_away_what_was_done_after_it() {
    let mut s = Replay::new(&[[110000; 4], [110000; 4], [110000; 4], [109700; 4]]);
    let at = |n: u32| START + n * 60;
    s.now = at(2);
    s.ask(&buy(Size::Lots(1.0), Some(Level::Price(1.098)), None)).unwrap();
    s.now = at(4);
    let end = s.account();
    // Gapped through the stop loss: 1.09700 from 1.10010 is -$310.
    assert_eq!(end.balance, 9_690.0);
    // Both going to minute 3 (it was open then) and to minute 1 (it didn't exist) undo the trade. Minute 4 doesn't.
    assert_eq!([4, 3, 2, 1].map(|n| end.trades_after(at(n))), [0, 1, 1, 1]);
    // Only the clock went back: the position is open again, and going forward gives the same.
    s.back(at(3));
    assert_eq!((s.account().positions.len(), s.account().balance), (1, 10_000.0));
    s.now = at(4);
    assert_eq!(s.account(), end);
    // At the minute it was bought it's still there; before that it's gone for good.
    s.back(at(2));
    assert_eq!(s.account().positions.len(), 1);
    s.back(at(1));
    s.now = at(4);
    let a = s.account();
    assert_eq!((a.balance, a.fills.len()), (10_000.0, 0));
}

/// Prices that jump around, with gaps in price and in time, and a spread that changes.
fn random_minutes(symbol: &Symbol) -> Vec<Minute> {
    let mut price = if symbol.id == "EUR_USD" { 110_000 } else { 2_000_000 };
    let size = if symbol.id == "EUR_USD" { 15 } else { 300 };
    let mut time = START;
    (0..fastrand::usize(30..150))
        .map(|_| {
            time += if fastrand::u32(..20) == 0 { 60 * fastrand::u32(2..3000) } else { 60 };
            if fastrand::u32(..15) == 0 {
                price += fastrand::i32(-10 * size..=10 * size);
            }
            let open = price;
            let close = open + fastrand::i32(-size..=size);
            let (high, low) = (open.max(close) + fastrand::i32(0..size), open.min(close) - fastrand::i32(0..size));
            price = close + fastrand::i32(-2..=2);
            let bid = [open, high, low, close];
            let spread = fastrand::i32(1..size);
            Minute { time, bid, ask: bid.map(|p| p + spread), volume: 1 }
        })
        .collect()
}

fn random_ask(account: &Account) -> Ask {
    let symbol = account.terms.symbol;
    let pips = || fastrand::f64() * if symbol.id == "EUR_USD" { 8.0 } else { 160.0 };
    let maybe = |level: Level| fastrand::bool().then_some(level);
    let side = if fastrand::bool() { Side::Buy } else { Side::Sell };
    let id = fastrand::u32(1..=account.fills.len() as u32 + account.orders.len() as u32 + 1);
    match fastrand::u32(..12) {
        0..=2 => Ask::Place {
            side,
            at: None,
            size: Size::RiskPercent(1.0),
            stop: Some(Level::Pips(pips())),
            target: maybe(Level::R(1.5)),
        },
        3..=6 => {
            let kind = if fastrand::bool() { Pending::Limit } else { Pending::Stop };
            let up = (side == Side::Buy) == (kind == Pending::Stop);
            let away = pips() * symbol.pip * if up { 1.0 } else { -1.0 };
            let price = account.market(side) as f64 / 10f64.powi(symbol.decimals as i32) + away;
            let (stop, target) = (maybe(Level::Pips(pips())), maybe(Level::Pips(pips())));
            Ask::Place { side, at: Some((kind, price)), size: Size::Lots(0.37), stop, target }
        }
        7 => Ask::Change { id, price: None, stop: Some(maybe(Level::Pips(pips()))), target: None },
        8 => Ask::Close { id, size: maybe(Level::R(1.0)).map(|_| Size::Lots(0.05)) },
        9 => Ask::Reverse { id },
        10 => Ask::BreakEven { id },
        _ if fastrand::bool() => Ask::CloseAll,
        _ => Ask::Cancel { id },
    }
}

/// 1000 random sessions on both symbols, played minute by minute with orders and steps back in between.
#[test]
fn random_sessions_add_up_and_never_depend_on_how_they_were_played() {
    fastrand::seed(9);
    let (mut trades, mut unclear, mut stops, mut targets, mut undone, mut refused) = (0, 0, 0, 0, 0, 0);
    for i in 0..1000 {
        let terms = Terms {
            commission: [0.0, 7.0][i / 2 % 2],
            slippage: [0, 3][i / 4 % 2],
            ..terms(["EUR_USD", "XAU_USD"][i % 2])
        };
        let minutes = random_minutes(&terms.symbol);
        let ends: Vec<u32> = minutes.iter().map(|m| m.time + 60).collect();
        let mut s = Replay { terms, minutes, actions: vec![], now: ends[0] };
        let mut seen = 0;
        while seen + 1 < ends.len() {
            for _ in 0..fastrand::usize(..3) {
                let before = s.account();
                match s.ask(&random_ask(&before)) {
                    Ok(_) => {}
                    Err(_) => {
                        refused += 1;
                        assert_eq!(s.account(), before);
                    }
                }
            }
            if fastrand::u32(..60) == 0 {
                // Back, and forward again. If nothing the user did was after it, everything must be the same.
                let (now, old, count) = (s.now, s.account(), s.actions.len());
                let to = fastrand::usize(..=seen);
                s.back(ends[to]);
                assert!(s.account().fills.iter().all(|f| f.time <= ends[to]));
                if s.actions.len() == count {
                    s.now = now;
                    assert_eq!(s.account(), old);
                } else {
                    seen = to;
                    undone += 1;
                }
            }
            seen += 1;
            s.now = ends[seen];
        }

        let end = s.account();
        // Every moment on the way must have shown exactly the part of the end that had happened by then.
        for &now in &ends {
            let then = play(&s.terms, &s.minutes, &s.actions, now).unwrap();
            let actions: Vec<_> = s.actions.iter().filter(|(time, _)| *time <= now).cloned().collect();
            assert_eq!(play(&s.terms, &s.minutes, &actions, now).unwrap(), then);
            let count = end.fills.iter().take_while(|f| f.time <= now).count();
            assert_eq!(then.fills[..], end.fills[..count], "session {i} at {now}");
            let booked: f64 = then.trades.iter().map(|t| t.profit).sum();
            assert!((then.balance - 10_000.0 - booked).abs() < 1e-6);
        }
        // Jumping from fill to fill passes every fill time once and ends the same.
        let mut now = ends[0];
        while let Some(time) = end.first_fill_after(now) {
            now = time;
            assert!(play(&s.terms, &s.minutes, &s.actions, now).unwrap().fills.iter().any(|f| f.time == now));
        }

        // The balance once more, from entry and exit prices alone.
        let scale = 10f64.powi(s.terms.symbol.decimals as i32);
        let mut balance = 10_000.0;
        for t in &end.trades {
            let points = if t.side == Side::Buy { t.exit - t.entry } else { t.entry - t.exit };
            balance += points as f64 / scale * t.units as f64;
            balance -= s.terms.commission * t.units as f64 / s.terms.symbol.lot as f64;
            assert!(t.units > 0 && t.opened <= t.closed);
        }
        assert!((end.balance - balance).abs() < 1e-6, "session {i}: {} is not {balance}", end.balance);

        // Every fill must be a price that existed in its minute, on the right side, give or take the slippage.
        for f in &end.fills {
            let m = s.minutes.iter().find(|m| m.time + 60 == f.time).unwrap();
            let opening = matches!(f.what, What::Market | What::Limit | What::Stop);
            let quotes = if (f.side == Side::Buy) == opening { m.ask } else { m.bid };
            let slip = if matches!(f.what, What::Limit | What::Target) { 0 } else { s.terms.slippage };
            let range = quotes[2] as i64 - slip..=quotes[1] as i64 + slip;
            assert!(range.contains(&f.price), "session {i}: {f:?} {m:?}");
        }
        trades += end.trades.len();
        unclear += end.trades.iter().filter(|t| t.unclear).count();
        stops += end.trades.iter().filter(|t| t.why == What::StopLoss).count();
        targets += end.trades.iter().filter(|t| t.why == What::Target).count();
    }
    println!(
        "{trades} trades, {stops} stops, {targets} targets, {unclear} unclear, {undone} undone, {refused} refused"
    );
    assert!(trades > 10_000 && stops > 3000 && targets > 1000 && unclear > 300 && undone > 500 && refused > 1000);
}

/// The smallest amount under $100 that anybody could type is less than $100.
#[test]
fn not_even_a_hair_more_than_the_risk() {
    let eur = seen(terms("EUR_USD"), 110_000, 110_010);
    let lots = |size| units(&eur, &buy(size, Some(Level::Pips(20.0)), None));
    assert_eq!(lots(Size::Risk(99.999_999_999_95)), Ok(49_000));
    assert_eq!(lots(Size::RiskPercent(0.999_999_999_999_5)), Ok(49_000));
    // What a computer's fractions make of exactly $100 is $100.
    for hundred in [0.1 * 1000.0, 33.3 + 66.7, 1.1 * 100.0 - 10.0, 100.0 / 3.0 * 3.0] {
        assert_eq!(lots(Size::Risk(hundred)), Ok(50_000), "{hundred:e}");
    }
}
