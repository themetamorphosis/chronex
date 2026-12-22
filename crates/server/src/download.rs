//! Fills missing days in the history files from Dukascopy.
//!
//! Each finished day is saved in `data/history/partial/`, so a stopped download continues where it was.
//! The history file itself is only replaced once every day is there and the new file has been read back.

use std::{
    collections::HashSet,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use chrono::{DateTime, Datelike, Days, NaiveDate, Utc, Weekday};
use tv_core::{Minute, Symbol, market_open};

pub const DUKASCOPY: &str = "https://datafeed.dukascopy.com/datafeed";
const AT_ONCE: usize = 6;
const ATTEMPTS: u32 = 6;
/// With a pause set, a refusal is waited out: this many tries, each wait at most `LONGEST_WAIT` first waits.
const PATIENT_ATTEMPTS: u32 = 100;
const LONGEST_WAIT: u32 = 900;
/// The market never closes for longer than this, weekends aside. More empty days means the source is broken.
const LONGEST_HOLIDAY: u64 = 3;

pub struct Settings {
    pub source: String,
    /// First day to download, if earlier than the first one in the file.
    pub from: Option<NaiveDate>,
    /// For long downloads: one request at a time with this long between them, and far more patience.
    pub pause: Option<Duration>,
    /// Last day to download.
    pub until: NaiveDate,
    /// Wait before the first retry. Doubles after each one.
    pub retry_wait: Duration,
}

pub fn parse_until(text: Option<String>) -> Result<NaiveDate, String> {
    let yesterday = Utc::now().date_naive() - Days::new(1);
    let Some(text) = text else { return Ok(yesterday) };
    match text.parse() {
        Ok(day) if day <= yesterday => Ok(day),
        Ok(_) => Err("--until can't be later than yesterday, because today isn't finished".into()),
        Err(_) => Err("--until must look like 2026-12-21".into()),
    }
}

pub fn parse_from(text: Option<String>, until: NaiveDate) -> Result<Option<NaiveDate>, String> {
    let Some(text) = text else { return Ok(None) };
    match text.parse() {
        Ok(day) if day <= until => Ok(Some(day)),
        _ => Err(format!("--from must look like 2003-05-05 and not be later than {until}")),
    }
}

pub fn parse_wait(text: &str) -> Result<Duration, String> {
    let seconds = text.parse().ok().and_then(|s| Duration::try_from_secs_f64(s).ok());
    seconds.filter(|d| d.as_secs() <= 60).ok_or("--retry-wait and --pause must be from 0 to 60 seconds".into())
}

pub fn run(history: &Path, symbols: &[Symbol], settings: &Settings) -> Result<(), String> {
    let lock_path = history.join(".download.lock");
    let lock = File::create(&lock_path).map_err(|e| format!("{}: {e}", lock_path.display()))?;
    lock.try_lock().map_err(|_| "another download is already running")?;
    for symbol in symbols {
        fill(history, *symbol, settings).map_err(|e| format!("{}: {e}", symbol.name))?;
    }
    println!("Done.");
    Ok(())
}

fn fill(history: &Path, symbol: Symbol, settings: &Settings) -> Result<(), String> {
    let path = history.join(symbol.file_name());
    let old = crate::load(&path, symbol)?;
    let missing = missing_days(&old, settings.from, settings.until)?;
    if missing.is_empty() {
        println!("{}: nothing missing up to {}", symbol.name, settings.until);
        return Ok(());
    }

    let partial = history.join("partial").join(symbol.id);
    fs::create_dir_all(&partial).map_err(|e| format!("{}: {e}", partial.display()))?;
    let day_file = |day: NaiveDate| partial.join(format!("{day}.csv.gz"));
    // A saved day that can't be read is downloaded again.
    let saved = |day: NaiveDate| {
        let minutes = crate::load(&day_file(day), symbol).ok()?;
        (!minutes.is_empty() && minutes.iter().all(|m| date(m.time) == day)).then_some(minutes)
    };

    let todo: Vec<_> = missing.iter().copied().filter(|&day| saved(day).is_none()).collect();
    println!("{}: {} days missing, {} already saved", symbol.name, missing.len(), missing.len() - todo.len());
    let empty = fetch_all(&todo, symbol, settings, |day, minutes| {
        write_safely(&day_file(day), || minutes.iter().map(|m| Ok(*m)), symbol).map(|_| ())
    })?;
    check_empty_days(&empty, &missing)?;

    let new: Vec<_> = missing.into_iter().filter(|day| !empty.contains(day)).collect();
    let mut added = 0;
    if !new.is_empty() {
        // Keeps the file from before this download, in case the new prices turn out to be wrong.
        let previous = history.join(format!("{}_M1.previous.csv.gz", symbol.id));
        write_safely(&previous, || old.iter().map(|m| Ok(*m)), symbol)?;
        added = write_safely(&path, || merged(&old, &new, saved), symbol)? - old.len();
        for file in new.iter().map(|day| day_file(*day)) {
            fs::remove_file(&file).map_err(|e| format!("{}: {e}", file.display()))?;
        }
    }
    println!("{}: added {added} minutes on {} days", symbol.name, new.len());
    if !empty.is_empty() {
        let days: Vec<_> = empty.iter().map(NaiveDate::to_string).collect();
        println!("{}: no prices for {} (holiday, or not published yet)", symbol.name, days.join(", "));
    }
    Ok(())
}

/// The old minutes with those of the new days in between, one day at a time: all of them together are hundreds of
/// megabytes. The old ones have nothing on the new days.
fn merged(
    old: &[Minute],
    new: &[NaiveDate],
    saved: impl Fn(NaiveDate) -> Option<Vec<Minute>>,
) -> impl Iterator<Item = Result<Minute, String>> {
    let mut rest = old;
    new.iter().map(Some).chain([None]).flat_map(move |day| {
        let until = day.map_or(rest.len(), |day| rest.partition_point(|m| date(m.time) < *day));
        let (before, later) = rest.split_at(until);
        rest = later;
        let day: Vec<_> = match day.map(|day| saved(*day).ok_or(day)) {
            None => vec![],
            Some(Ok(minutes)) => minutes.into_iter().map(Ok).collect(),
            Some(Err(day)) => vec![Err(format!("the saved day {day} can't be read back"))],
        };
        before.iter().map(|m| Ok(*m)).chain(day)
    })
}

fn date(time: u32) -> NaiveDate {
    DateTime::from_timestamp(time as i64, 0).unwrap().date_naive()
}

/// Days without a single price, from `from` or the first day in the file, whichever is earlier.
/// Saturdays are always closed.
fn missing_days(minutes: &[Minute], from: Option<NaiveDate>, until: NaiveDate) -> Result<Vec<NaiveDate>, String> {
    let first = date(minutes.first().ok_or("the file has no prices in it")?.time);
    let first = from.map_or(first, |from| from.min(first));
    let have: HashSet<_> = minutes.iter().map(|m| m.time / 86400).collect();
    let number = |day: NaiveDate| (day.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() / 86400) as u32;
    Ok(first
        .iter_days()
        .take_while(|day| *day <= until)
        .filter(|day| day.weekday() != Weekday::Sat && !have.contains(&number(*day)))
        .collect())
}

/// Downloads the days, a few at once, and saves each one as soon as it's complete.
/// Returns the days without trading. If one day fails for good, the rest isn't started.
fn fetch_all(
    days: &[NaiveDate],
    symbol: Symbol,
    settings: &Settings,
    save: impl Fn(NaiveDate, &[Minute]) -> Result<(), String> + Sync,
) -> Result<Vec<NaiveDate>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into();
    let queue = Mutex::new(days.iter());
    let stop = AtomicBool::new(false);
    let empty = Mutex::new(Vec::new());
    let problem = Mutex::new(None);
    let done = Mutex::new(0usize);

    std::thread::scope(|scope| {
        for _ in 0..if settings.pause.is_some() { 1 } else { AT_ONCE } {
            scope.spawn(|| {
                while !stop.load(Ordering::Relaxed) {
                    let Some(&day) = queue.lock().unwrap().next() else { break };
                    let result = fetch_day(&agent, symbol, day, settings, &stop).and_then(|minutes| {
                        if minutes.is_empty() {
                            empty.lock().unwrap().push(day);
                            return Ok(());
                        }
                        save(day, &minutes)
                    });
                    if let Err(e) = result {
                        stop.store(true, Ordering::Relaxed);
                        problem.lock().unwrap().get_or_insert(format!("{day}: {e}"));
                        break;
                    }
                    let mut done = done.lock().unwrap();
                    *done += 1;
                    if (*done).is_multiple_of(20) || *done == days.len() {
                        println!("{}: {done} of {} days", symbol.name, days.len());
                    }
                }
            });
        }
    });

    if let Some(e) = problem.into_inner().unwrap() {
        return Err(format!(
            "stopped after {} of {} days. {e}\nThe price file was not changed. Finished days are saved; run the same command again to continue.",
            done.into_inner().unwrap(),
            days.len(),
        ));
    }
    let mut empty = empty.into_inner().unwrap();
    empty.sort();
    Ok(empty)
}

fn check_empty_days(empty: &[NaiveDate], missing: &[NaiveDate]) -> Result<(), String> {
    let mut in_a_row = 0;
    for day in missing {
        let follows =
            in_a_row > 0 && empty.contains(&(*day - Days::new(if day.weekday() == Weekday::Sun { 2 } else { 1 })));
        in_a_row = match (empty.contains(day), follows) {
            (false, _) => 0,
            (true, false) => 1,
            (true, true) => in_a_row + 1,
        };
        if in_a_row > LONGEST_HOLIDAY {
            return Err(format!(
                "the source has nothing for {in_a_row} trading days in a row up to {day}. That's no holiday, so the price file was not changed."
            ));
        }
    }
    Ok(())
}

/// One day of minutes. Empty if there was no trading.
fn fetch_day(
    agent: &ureq::Agent,
    symbol: Symbol,
    day: NaiveDate,
    settings: &Settings,
    stop: &AtomicBool,
) -> Result<Vec<Minute>, String> {
    let get = |side: &str| {
        let url = format!(
            "{}/{}/{}/{:02}/{:02}/{side}_candles_min_1.bi5",
            settings.source,
            symbol.id.replace('_', ""),
            day.year(),
            day.month0(), // January is 00
            day.day(),
        );
        with_retries(settings.retry_wait, settings.pause.is_some(), stop, || {
            std::thread::sleep(settings.pause.unwrap_or_default());
            let Some(packed) = get_once(agent, &url)? else { return Ok(Vec::new()) };
            unpack(&packed).map_err(|e| Problem {
                text: format!("{side} file is damaged: {e}"),
                wait: None,
                refused: false,
            })
        })
    };
    let (bid, ask) = (get("BID")?, get("ASK")?);
    combine(symbol, day, &bid, &ask)
}

struct Problem {
    text: String,
    /// How long the server asked us to wait.
    wait: Option<Duration>,
    /// The server refused because we ask too often.
    refused: bool,
}

fn with_retries<T>(
    first_wait: Duration,
    patient: bool,
    stop: &AtomicBool,
    mut attempt: impl FnMut() -> Result<T, Problem>,
) -> Result<T, String> {
    let attempts = if patient { PATIENT_ATTEMPTS } else { ATTEMPTS };
    let mut wait = first_wait;
    for number in 1.. {
        let problem = match attempt() {
            Ok(value) => return Ok(value),
            Err(problem) => problem,
        };
        if number == attempts || stop.load(Ordering::Relaxed) {
            return Err(format!("{} (tried {number} times)", problem.text));
        }
        let mut this_wait = wait.max(problem.wait.unwrap_or_default());
        wait *= 2;
        if patient {
            // A refusal isn't over in a second, so start with a minute's worth.
            if problem.refused {
                this_wait = this_wait.max(first_wait * 60);
            }
            wait = wait.min(first_wait * LONGEST_WAIT);
            println!("Waiting {:.0} seconds: {}", this_wait.as_secs_f64(), problem.text);
        }
        std::thread::sleep(this_wait);
    }
    unreachable!()
}

/// `None` if the source has no file for that day.
fn get_once(agent: &ureq::Agent, url: &str) -> Result<Option<Vec<u8>>, Problem> {
    let problem = |text: String| Problem { text, wait: None, refused: false };
    let mut reply = agent.get(url).call().map_err(|e| problem(format!("connection problem: {e}")))?;
    match reply.status().as_u16() {
        200 => {
            let body = reply.body_mut().read_to_vec();
            let body = body.map_err(|e| problem(format!("connection problem: {e}")))?;
            Ok((!body.is_empty()).then_some(body))
        }
        404 => Ok(None),
        status => {
            let header = reply.headers().get("retry-after").and_then(|v| v.to_str().ok()?.parse().ok());
            let wait = header.map(|seconds: u64| Duration::from_secs(seconds.min(120)));
            let message: String = reply.body_mut().read_to_string().unwrap_or_default().chars().take(300).collect();
            Err(Problem { text: format!("the source answered {status}: {message}"), wait, refused: status == 429 })
        }
    }
}

struct Record {
    second: u32,
    /// Open, high, low, close.
    prices: [i32; 4],
    volume: f32,
}

fn unpack(packed: &[u8]) -> Result<Vec<Record>, String> {
    let mut bytes = Vec::new();
    lzma_rs::lzma_decompress(&mut &packed[..], &mut bytes).map_err(|e| format!("{e:?}"))?;
    let (records, rest) = bytes.as_chunks::<24>();
    if !rest.is_empty() || records.is_empty() {
        return Err(format!("{} bytes isn't a whole number of records", bytes.len()));
    }
    let records: Vec<_> = records
        .iter()
        .map(|r| {
            let field = |i: usize| <[u8; 4]>::try_from(&r[i * 4..i * 4 + 4]).unwrap();
            let price = |i: usize| i32::from_be_bytes(field(i));
            // The source's order is open, close, low, high.
            let prices = [price(1), price(4), price(3), price(2)];
            Record { second: u32::from_be_bytes(field(0)), prices, volume: f32::from_be_bytes(field(5)) }
        })
        .collect();
    let mut previous = None;
    for r in &records {
        let [open, high, low, close] = r.prices;
        let in_order = r.second % 60 == 0 && r.second < 86400 && previous < Some(r.second);
        let possible = low > 0 && low <= open.min(close) && high >= open.max(close);
        if !in_order || !possible || !r.volume.is_finite() || r.volume < 0.0 {
            return Err(format!("impossible values at second {}", r.second));
        }
        previous = Some(r.second);
    }
    Ok(records)
}

fn combine(symbol: Symbol, day: NaiveDate, bid: &[Record], ask: &[Record]) -> Result<Vec<Minute>, String> {
    if !bid.iter().map(|r| r.second).eq(ask.iter().map(|r| r.second)) {
        return Err("the bid and ask files don't have the same minutes".into());
    }
    let midnight = day.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() as u32;
    let minutes = bid.iter().zip(ask).map(|(b, a)| Minute {
        time: midnight + b.second,
        bid: b.prices,
        ask: a.prices,
        volume: ((b.volume as f64 + a.volume as f64) * 1000.0).round() as u32,
    });
    let traded = bid.iter().zip(ask).map(|(b, a)| b.volume > 0.0 || a.volume > 0.0);
    Ok(minutes.zip(traded).filter(|(m, traded)| *traded && market_open(symbol.id, m.time)).map(|(m, _)| m).collect())
}

/// Writes next to the target, reads it back, and only then puts it in place in one move. Tells how many minutes it has.
/// `minutes` is asked twice, so that they never have to be in memory all at once.
fn write_safely<I>(path: &Path, minutes: impl Fn() -> I, symbol: Symbol) -> Result<usize, String>
where
    I: Iterator<Item = Result<Minute, String>>,
{
    let mut new = PathBuf::from(path).into_os_string();
    new.push(".new");
    let new = PathBuf::from(new);
    let at_new = |e: std::io::Error| format!("{}: {e}", new.display());

    let file = File::create(&new).map_err(at_new)?;
    let mut file = tv_core::write_each(file, minutes(), symbol.decimals).map_err(at_new)?;
    file.flush().and_then(|_| file.sync_all()).map_err(at_new)?;
    let (mut expected, mut count) = (minutes(), 0);
    let file = File::open(&new).map_err(at_new)?;
    let in_new = |e: String| format!("{}: {e}", new.display());
    // Reading also checks their order.
    for minute in tv_core::stream(file, symbol.decimals).map_err(in_new)? {
        let minute = minute.map_err(in_new)?;
        if expected.next() != Some(Ok(minute)) {
            return Err(format!("{} doesn't read back the same, so it isn't used", new.display()));
        }
        count += 1;
    }
    if expected.next().is_some() {
        return Err(format!("{} doesn't read back the same, so it isn't used", new.display()));
    }
    fs::rename(&new, path).map_err(at_new)?;
    File::open(path.parent().unwrap()).and_then(|dir| dir.sync_all()).map_err(at_new)?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        text.parse().unwrap()
    }

    #[test]
    fn unpacks_a_file_made_by_another_program() {
        // Made with Python's lzma module: (60, open 110001, close 110003, low 110000, high 110005, volume 1.5)
        let packed = &[
            93, 0, 0, 128, 0, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 104, 13, 95, 196, 27, 40, 247, 244, 154,
            105, 210, 37, 196, 216, 53, 220, 255, 96, 198, 96, 161, 63, 255, 153, 179, 0, 0,
        ];
        let records = unpack(packed).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(
            (records[0].second, records[0].prices, records[0].volume),
            (60, [110001, 110005, 110000, 110003], 1.5)
        );
        assert!(unpack(&packed[..packed.len() - 8]).is_err());
        assert!(unpack(b"<html>busy</html>").is_err());
    }

    /// All days are already saved, so nothing is downloaded. The old minutes are in memory once, and not again for
    /// putting the new ones in between, writing or checking.
    #[test]
    fn filling_a_long_history_keeps_it_in_memory_once() {
        let history = std::env::temp_dir().join(format!("chronex-memory-{}", std::process::id()));
        let _ = fs::remove_dir_all(&history);
        let symbol = Symbol::find("EUR_USD").unwrap();
        let partial = history.join("partial/EUR_USD");
        fs::create_dir_all(&partial).unwrap();
        let first = day("2024-03-04");
        let start = first.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() as u32;
        let all: Vec<_> = (0..130_000)
            .map(|i| Minute { time: start + i * 60, bid: [107112; 4], ask: [107113; 4], volume: i })
            .filter(|m| date(m.time).weekday() != Weekday::Sat)
            .collect();
        let new = [day("2024-03-06"), day("2024-04-10")];
        let old: Vec<_> = all.iter().copied().filter(|m| !new.contains(&date(m.time))).collect();
        for day in new {
            let minutes: Vec<_> = all.iter().copied().filter(|m| date(m.time) == day).collect();
            tv_core::write(File::create(partial.join(format!("{day}.csv.gz"))).unwrap(), &minutes, 5).unwrap();
        }
        let path = history.join(symbol.file_name());
        tv_core::write(File::create(&path).unwrap(), &old, 5).unwrap();
        let settings = Settings {
            source: "http://127.0.0.1:9".into(),
            from: None,
            pause: None,
            until: date(all[all.len() - 1].time),
            retry_wait: Duration::ZERO,
        };
        let once = size_of_val(&old[..]);
        let most = crate::memory::most(|| fill(&history, symbol, &settings).unwrap());
        assert!(crate::load(&path, symbol).unwrap() == all);
        fs::remove_dir_all(&history).unwrap();
        // Reading makes room for up to twice as many while it doesn't know how many there are.
        assert!(most < once * 5 / 2, "{most} bytes for {once} bytes of minutes");
    }

    #[test]
    fn long_gaps_are_not_holidays() {
        let days: Vec<_> = day("2025-12-01").iter_days().take(14).filter(|d| d.weekday() != Weekday::Sat).collect();
        assert!(check_empty_days(&days[..3], &days).is_ok());
        assert!(check_empty_days(&days[..4], &days).is_err());
        // Thursday, Friday, Sunday, Monday
        assert!(check_empty_days(&days[3..7], &days).is_err());
        assert!(check_empty_days(&[days[0], days[2], days[4], days[6]], &days).is_ok());
        assert!(check_empty_days(&days, &days).is_err());
    }
}
