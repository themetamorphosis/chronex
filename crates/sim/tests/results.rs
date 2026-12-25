//! Statistics, worked out by hand in the comments. SPEC.md 5.4.

use std::collections::HashMap;

use chrono::NaiveTime;
use tv_core::{Minute, Symbol};
use tv_sim::{
    Action, Closed, Session, Side, Statistics, Terms, What, closed, curve, drawdown, equity, play, splits, statistics,
};

/// Wednesday 14 February 2024, 13:30 UTC.
const START: u32 = 1_707_917_400;

/// Trade number `id` was open for `id` minutes.
fn trade(id: u32, profit: f64, r: Option<f64>) -> Closed {
    Closed {
        id,
        side: Side::Buy,
        units: 100_000,
        open: 0,
        opened: START,
        entry: 110_000,
        closed: START + id * 60,
        why: What::Closed,
        exit: 110_000.0,
        first_stop: None,
        target: None,
        reached: [0.0; 2],
        commission: 0.0,
        profit,
        risk: None,
        r,
        unclear: false,
    }
}

fn list(profits: &[(f64, Option<f64>)]) -> Vec<Closed> {
    profits.iter().zip(1..).map(|(&(profit, r), id)| trade(id, profit, r)).collect()
}

fn falls(balances: &[f64]) -> Option<(f64, f64)> {
    drawdown(&balances.iter().zip(START..).map(|(b, t)| (t, *b)).collect::<Vec<_>>())
}

fn close(found: Option<f64>, expected: f64) {
    assert!(found.is_some_and(|f| (f - expected).abs() < 1e-9), "{found:?} isn't {expected}");
}

#[test]
fn no_trades() {
    let expected = Statistics {
        trades: 0,
        wins: 0,
        losses: 0,
        net: 0.0,
        win_rate: None,
        profit_factor: None,
        average_r: None,
        expectancy: None,
        largest_win: None,
        largest_loss: None,
        winning_run: 0,
        losing_run: 0,
        average_time: None,
    };
    assert_eq!(statistics(&[]), expected);
    assert!(statistics(&[]).net.is_sign_positive(), "never -0");
    assert_eq!(falls(&[1000.0]), None);
}

#[test]
fn only_wins() {
    // 30 + 10 = 40, 20 each. Nothing was lost to divide by.
    let s = statistics(&list(&[(30.0, Some(1.5)), (10.0, Some(0.5))]));
    assert_eq!((s.trades, s.wins, s.losses, s.net), (2, 2, 0, 40.0));
    assert_eq!((s.win_rate, s.profit_factor, s.average_r, s.expectancy), (Some(1.0), None, Some(1.0), Some(20.0)));
    assert_eq!((s.largest_win, s.largest_loss, s.winning_run, s.losing_run), (Some(30.0), None, 2, 0));
    assert_eq!(falls(&[1000.0, 1030.0, 1040.0]), Some((0.0, 0.0)));
}

#[test]
fn only_losses() {
    // Without a stop loss there is no R.
    let s = statistics(&list(&[(-30.0, None), (-10.0, None)]));
    assert_eq!((s.trades, s.wins, s.losses, s.net), (2, 0, 2, -40.0));
    assert_eq!((s.win_rate, s.profit_factor, s.average_r, s.expectancy), (Some(0.0), Some(0.0), None, Some(-20.0)));
    assert!(s.profit_factor.unwrap().is_sign_positive(), "never -0");
    assert_eq!((s.largest_win, s.largest_loss, s.winning_run, s.losing_run), (None, Some(-30.0), 0, 2));
    // From the start itself: 40 of 1000.
    assert_eq!(falls(&[1000.0, 970.0, 960.0]), Some((40.0, 0.04)));
}

#[test]
fn a_mixed_list() {
    let s = statistics(&list(&[
        (100.0, Some(1.0)),
        (50.0, None),
        (-60.0, Some(-1.0)),
        (0.0, Some(0.0)),
        (-40.0, Some(-1.0)),
        (-20.0, None),
        (200.0, Some(2.0)),
    ]));
    assert_eq!((s.trades, s.wins, s.losses, s.net), (7, 3, 3, 230.0));
    close(s.win_rate, 3.0 / 7.0);
    // Won 100 + 50 + 200 = 350, lost 60 + 40 + 20 = 120.
    close(s.profit_factor, 350.0 / 120.0);
    // 1 - 1 + 0 - 1 + 2 = 1, over the five that have one.
    close(s.average_r, 0.2);
    close(s.expectancy, 230.0 / 7.0);
    assert_eq!((s.largest_win, s.largest_loss), (Some(200.0), Some(-60.0)));
    // The zero stands between -60 and -40, so the longest losing run is -40, -20.
    assert_eq!((s.winning_run, s.losing_run), (2, 2));
    // 1 to 7 minutes: 4 on average.
    assert_eq!(s.average_time, Some(240.0));
    // The top is 1150, the bottom after it 1030.
    let (money, part) = falls(&[1000.0, 1100.0, 1150.0, 1090.0, 1090.0, 1050.0, 1030.0, 1230.0]).unwrap();
    assert_eq!(money, 120.0);
    close(Some(part), 120.0 / 1150.0);
    // The deepest in dollars is 150 of 3000, the deepest in % is 100 of 1000.
    assert_eq!(falls(&[1000.0, 900.0, 3000.0, 2850.0]), Some((150.0, 0.1)));
}

/// 1 point on 1 lot is $1. The bid stands at 1.10000, 1.10100, 1.10400 and 1.10400, the ask 1 pip higher.
#[test]
fn parts_of_a_trade_are_one_trade() {
    let minute = |(i, bid): (u32, i32)| Minute { time: START + i * 60, bid: [bid; 4], ask: [bid + 10; 4], volume: 1 };
    let minutes: Vec<_> = (0..).zip([110_000, 110_100, 110_400, 110_400]).map(minute).collect();
    let terms = Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 10_000.0, commission: 10.0, slippage: 0 };
    let buy = |stop| Action::Market { side: Side::Buy, units: 100_000, stop, target: None };
    let at = |n: u32| START + n * 60;
    let actions = [
        (at(1), buy(Some(109_910))),
        (at(1), buy(None)),
        (at(2), Action::Close { id: 1, units: 50_000 }),
        (at(2), Action::Close { id: 2, units: 100_000 }),
        (at(3), Action::Close { id: 1, units: 25_000 }),
        (at(4), Action::Close { id: 1, units: 25_000 }),
    ];
    // Bought at 1.10010. Half closes at 1.10100: 90 / 2 - 5 = $40. 1R of that half is 100 / 2 = $50.
    let account = play(&terms, &minutes, &actions, at(2)).unwrap();
    let trades = closed(&account);
    let t = &trades[0];
    assert_eq!((t.id, t.units, t.open, t.exit, t.profit, t.r), (1, 50_000, 50_000, 110_100.0, 40.0, Some(0.8)));
    assert_eq!((trades[1].id, trades[1].profit, trades[1].r), (2, 80.0, None));

    // The rest at 1.10400: 390 / 2 - 5 = $190. Together $230 of 1R = $100, at 1.10250 on average.
    let account = play(&terms, &minutes, &actions, at(4)).unwrap();
    let trades = closed(&account);
    assert_eq!(trades.iter().map(|t| t.id).collect::<Vec<_>>(), [2, 1], "in the order they ended");
    let t = &trades[1];
    assert_eq!((t.units, t.open, t.exit, t.commission, t.profit), (100_000, 0, 110_250.0, 10.0, 230.0));
    assert_eq!((t.r, t.opened, t.closed), (Some(2.3), at(1), at(4)));
    assert_eq!(statistics(&trades).net, account.balance - 10_000.0);
    let points = [(at(0), 10_000.0), (at(2), 10_040.0), (at(2), 10_120.0), (at(3), 10_215.0), (at(4), 10_310.0)];
    assert_eq!(curve(&account, at(0)), points);
}

#[test]
fn splits_by_side_session_weekday_hour_and_tag() {
    let at = |text: &str| chrono::DateTime::parse_from_rfc3339(text).unwrap().timestamp() as u32;
    let made = |id, side, opened: &str, profit| Closed {
        side,
        opened: at(opened),
        closed: at(opened),
        ..trade(id, profit, None)
    };
    let trades = [
        // London starts at 08:00 UTC in winter and at 07:00 UTC in summer.
        made(1, Side::Buy, "2024-01-10T07:59:00Z", 1.0),
        made(2, Side::Sell, "2024-01-10T08:00:00Z", 2.0),
        made(3, Side::Buy, "2024-07-10T07:00:00Z", 4.0),
        // New York starts at 12:00 UTC in summer. In UTC+6 it is already Thursday.
        made(4, Side::Buy, "2024-07-10T18:30:00Z", 8.0),
    ];
    let usual = [Session::Asia, Session::London, Session::NewYork].map(|s| (s, s.usual_start()));
    let tags = HashMap::from([(1, vec!["b".to_string(), "A".to_string()]), (2, vec!["b".to_string()]), (3, vec![])]);
    let found = |starts: &[(Session, NaiveTime)]| {
        let one = |(name, groups): (&'static str, Vec<(String, Statistics)>)| {
            (name, groups.into_iter().map(|(name, s)| format!("{name} {}", s.net)).collect::<Vec<_>>().join(", "))
        };
        splits(&trades, "Etc/GMT-6".parse().unwrap(), starts, &tags).into_iter().map(one).collect::<Vec<_>>()
    };
    assert_eq!(
        found(&usual),
        [
            ("Side", "Long 13, Short 2".to_string()),
            ("Session", "Asia 1, London 6, New York 8".to_string()),
            ("Weekday", "Wednesday 7, Thursday 8".to_string()),
            // 13:59, 14:00, 13:00 and 00:30.
            ("Hour", "00:00 8, 13:00 5, 14:00 2".to_string()),
            ("Tag", "A 1, b 3, No tag 12".to_string()),
        ]
    );
    let mut early = usual;
    early[1].1 = NaiveTime::from_hms_opt(7, 0, 0).unwrap();
    assert_eq!(found(&early)[1].1, "London 7, New York 8");
}

/// Every trade is closed in two parts, and the first part of the next one comes in between.
#[test]
fn thousands_of_trades_take_no_longer_each_than_a_few() {
    let minute = Minute { time: START, bid: [110_000; 4], ask: [110_000; 4], volume: 1 };
    let terms = Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 1e6, commission: 0.0, slippage: 0 };
    let quickest = |count: u32| {
        let mut account = play(&terms, &[minute], &[], START + 60).unwrap();
        let part = |id| Action::Close { id, units: 1000 };
        for id in 1..=count {
            account
                .act(START + 60, &Action::Market { side: Side::Buy, units: 2000, stop: None, target: None })
                .unwrap();
            account.act(START + 60, &part(id)).unwrap();
            if id > 1 {
                account.act(START + 60, &part(id - 1)).unwrap();
            }
        }
        let once = |_| {
            let start = std::time::Instant::now();
            let list = closed(&account);
            // The last one is only half closed, but its half came before the end of the one before it.
            let mut order: Vec<_> = (1..count - 1).collect();
            order.extend([count, count - 1]);
            assert!(list.iter().map(|c| c.id).eq(order), "in the order of their last part");
            assert!(list.iter().all(|c| c.units == if c.id == count { 1000 } else { 2000 }));
            start.elapsed()
        };
        (0..5).map(once).min().unwrap()
    };
    let (few, many) = (quickest(1000), quickest(20_000));
    assert!(many < few * 100, "{many:?} for 20,000 trades and {few:?} for 1,000");
}

/// 1 lot of EUR/USD with $10,000. $1,000 down after two minutes, and closed with a profit of $100.
#[test]
fn an_open_trade_counts_in_equity_and_drawdown() {
    let minutes: Vec<_> = [110_000, 109_500, 109_000, 110_500, 110_100]
        .iter()
        .zip(0..)
        .map(|(p, i)| Minute { time: START + i * 60, bid: [*p; 4], ask: [*p; 4], volume: 1 })
        .collect();
    let at = |minute: u32| START + minute * 60;
    let terms = Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 10_000.0, commission: 0.0, slippage: 0 };
    let buy = (at(1), Action::Market { side: Side::Buy, units: 100_000, stop: None, target: None });
    let actions = [buy, (at(5), Action::Close { id: 1, units: 100_000 })];
    let list = |now| {
        let account = play(&terms, &minutes, &actions, now).unwrap();
        (equity(&account, at(0)), account.falls.worst, statistics(&closed(&account)).net)
    };
    let (first, bought) = ((at(0), 10_000.0), (at(1), 10_000.0));
    // Where the fall within the day began.
    let before = (at(2), 9_500.0);
    let (low, high, end) = ((at(3), 9_000.0), (at(4), 10_500.0), (at(5), 10_100.0));
    assert_eq!(list(at(1)), (vec![first, bought], (0.0, 0.0), 0.0));
    // Nothing is closed yet.
    assert_eq!(list(at(3)), (vec![first, bought, before, low], (1000.0, 0.1), 0.0));
    assert_eq!(list(at(4)), (vec![first, bought, before, low, high], (1000.0, 0.1), 0.0));
    assert_eq!(list(at(5)), (vec![first, bought, before, low, high, end], (1000.0, 0.1), 100.0));
    // The balance after what closed is what it always was.
    assert_eq!(curve(&play(&terms, &minutes, &actions, at(5)).unwrap(), at(0)), [first, end]);
}

/// Going there in steps, as a replay does, or at once: the same. And no more points than days and fills need.
#[test]
fn equity_is_the_same_however_the_clock_got_there() {
    fastrand::seed(7);
    let mut price = 110_000;
    let mut minute = |i: u32| {
        price += fastrand::i32(-20..=20);
        Minute { time: START + i * 60, bid: [price; 4], ask: [price + 3; 4], volume: 1 }
    };
    let minutes: Vec<_> = (0..10 * 1440).map(&mut minute).collect();
    let terms = Terms { symbol: Symbol::find("EUR_USD").unwrap(), balance: 10_000.0, commission: 7.0, slippage: 1 };
    let buy = |units| Action::Market { side: Side::Buy, units, stop: None, target: None };
    let at = |minute: u32| START + minute * 60;
    let actions = [
        (at(30), buy(50_000)),
        (at(2000), buy(20_000)),
        (at(5000), Action::Close { id: 1, units: 10_000 }),
        (at(9000), Action::Close { id: 2, units: 20_000 }),
    ];
    let end = at(minutes.len() as u32);
    let whole = play(&terms, &minutes, &actions, end).unwrap();
    let mut stepped = play(&terms, &minutes, &[], at(1)).unwrap();
    let mut rest = &actions[..];
    let (mut falls, mut now) = (tv_sim::Falls::from(10_000.0), at(1));
    while now < end {
        stepped.advance(&minutes, now);
        while let Some(((time, action), later)) = rest.split_first().filter(|((time, _), _)| *time == now) {
            falls.next(stepped.equity());
            stepped.act(*time, action).unwrap();
            rest = later;
        }
        falls.next(stepped.equity());
        now += 60;
    }
    stepped.advance(&minutes, end);
    falls.next(stepped.equity());
    assert_eq!(stepped, whole);
    assert_eq!(falls.worst, whole.falls.worst, "the plain rule over every minute");
    // The curve shows the fall that the drawdown tells, and ends with what the account is worth, wherever it stops.
    for now in (at(1)..=end).step_by(97 * 60) {
        let account = play(&terms, &minutes, &actions, now).unwrap();
        let list = equity(&account, START);
        assert_eq!(list.last().unwrap().1, account.equity(), "at {now}");
        assert_eq!(drawdown(&list).map_or(0.0, |d| d.0), account.falls.worst.0, "at {now}");
    }
    let list = equity(&whole, START);
    assert!(list.len() <= 1 + 5 * (11 + 4) + 4, "{} points", list.len());
    assert!(list.windows(2).all(|w| w[0].0 <= w[1].0));
    assert_eq!(list.last().map(|p| p.0 <= end), Some(true));
}
