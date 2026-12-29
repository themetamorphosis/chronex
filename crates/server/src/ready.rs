//! The ready-made EUR/USD prices: one file for every year, and a list of them.
//!
//! `share` makes them from the price file, for uploading. `run` gets those years that are missing here and puts them into
//! the price file. A line that drops or is slow goes on from the last byte. Every file is read as a whole before
//! anything is changed.

use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

use chrono::{DateTime, Datelike, NaiveDate};
use tv_core::{Minute, Symbol};

use crate::download::{self, Progress};

/// The folder that the files are in.
pub const URL: &str = "https://github.com/themetamorphosis/chronex/releases/download/eurusd-ready";
/// The pair that there are files for.
pub const SYMBOL: &str = "EUR_USD";
/// The bar moves on by this many bytes.
const PIECE: u64 = 1 << 16;
/// One request. A slow line needs several, so that a dead one is noticed.
const LONGEST: Duration = Duration::from_secs(60);
/// This many in a row that bring nothing.
const ATTEMPTS: u32 = 6;
/// So many parts are compressed at once.
const AT_ONCE: usize = 4;
/// The first day asked for can be a weekend or a holiday.
const CLOSED: u32 = 7 * 86400;

/// One line of the list.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Year {
    year: i32,
    bytes: u64,
    /// How many minutes.
    count: usize,
    first: u32,
    last: u32,
}

impl Year {
    fn file_name(&self, symbol: Symbol) -> String {
        format!("{}_{}.csv.gz", symbol.id, self.year)
    }

    fn line(&self) -> String {
        format!("{} {} {} {} {}\n", self.year, self.bytes, self.count, self.first, self.last)
    }

    fn parse(line: &str) -> Option<Year> {
        let mut words = line.split(' ');
        let mut next = || words.next();
        let year = Year {
            year: next()?.parse().ok()?,
            bytes: next()?.parse().ok()?,
            count: next()?.parse().ok()?,
            first: next()?.parse().ok()?,
            last: next()?.parse().ok()?,
        };
        (next().is_none() && year.first <= year.last).then_some(year)
    }
}

fn list_name(symbol: Symbol) -> String {
    format!("{}_years.txt", symbol.id)
}

fn parse_list(text: &str) -> Option<Vec<Year>> {
    let years = text.lines().map(Year::parse).collect::<Option<Vec<_>>>()?;
    (!years.is_empty() && years.windows(2).all(|two| two[0].last < two[1].first)).then_some(years)
}

fn at(path: &Path, e: std::io::Error) -> String {
    format!("{}: {e}", path.display())
}

/// One minute after the other, because all of them together are hundreds of megabytes.
fn minutes(path: &Path, symbol: Symbol) -> Box<dyn Iterator<Item = Result<Minute, String>>> {
    let stream = File::open(path).map_err(|e| at(path, e)).and_then(|file| tv_core::stream(file, symbol.decimals));
    match stream {
        Ok(stream) => {
            let file = path.display().to_string();
            Box::new(stream.map(move |row| row.map_err(|e| format!("{} ({file}): {e}", symbol.id))))
        }
        Err(e) => Box::new(std::iter::once(Err(e))),
    }
}

/// Makes the files to upload. Those of years that are still the same are left as they are.
pub fn share(history: &Path, folder: &Path, symbol: Symbol) -> Result<(), String> {
    let _lock = download::lock(history)?;
    fs::create_dir_all(folder).map_err(|e| at(folder, e))?;
    let list = folder.join(list_name(symbol));
    let before = fs::read_to_string(&list).ok().and_then(|text| parse_list(&text)).unwrap_or_default();
    let mut years = Vec::new();
    let mut finish = |all: &[Minute]| -> Result<(), String> {
        let (Some(first), Some(last)) = (all.first(), all.last()) else { return Ok(()) };
        let year = date(first.time).year();
        let mut this = Year { year, bytes: 0, count: all.len(), first: first.time, last: last.time };
        let path = folder.join(this.file_name(symbol));
        let size = || fs::metadata(&path).map_or(0, |file| file.len());
        let same = before.iter().find(|old| Year { bytes: 0, ..**old } == this).is_some_and(|old| old.bytes == size())
            && minutes(&path, symbol).eq(all.iter().copied().map(Ok));
        if !same {
            download::write_safely(&path, || all.iter().map(|m| Ok(*m)), symbol)?;
            println!("{year}: {} minutes", all.len());
        }
        this.bytes = size();
        years.push(this);
        Ok(())
    };
    let mut all: Vec<Minute> = Vec::new();
    for minute in minutes(&history.join(symbol.file_name()), symbol) {
        let minute = minute?;
        if all.last().is_some_and(|last| date(last.time).year() != date(minute.time).year()) {
            finish(&all)?;
            all.clear();
        }
        all.push(minute);
    }
    finish(&all)?;
    if years.is_empty() {
        return Err("the price file has no prices in it".into());
    }
    if years != before {
        fs::write(&list, years.iter().map(Year::line).collect::<String>()).map_err(|e| at(&list, e))?;
    }
    println!("Done. The files are in {}, up to {}.", folder.display(), date(years.last().unwrap().last));
    Ok(())
}

fn date(time: u32) -> NaiveDate {
    DateTime::from_timestamp(time as i64, 0).unwrap().date_naive()
}

/// Gets the prices from this day on, as far as they aren't here. Tells whether there are new ones. What is here already
/// stays.
pub fn run(
    history: &Path,
    symbol: Symbol,
    url: &str,
    from: NaiveDate,
    retry_wait: Duration,
    progress: &Progress,
    refresh: bool,
) -> Result<bool, String> {
    let _lock = download::lock(history)?;
    // Left by an app that was closed in the middle of it.
    for old in fs::read_dir(history).map_err(|e| at(history, e))?.flatten() {
        let name = old.file_name();
        if name.to_str().is_some_and(|name| name.starts_with(symbol.id) && name.ends_with(".ready")) {
            let _ = fs::remove_file(old.path());
        }
    }
    let mut parts = Vec::new();
    let ended = get_and_merge(history, symbol, url, from, retry_wait, progress, &mut parts, refresh);
    for part in parts {
        let _ = fs::remove_file(part);
    }
    ended
}

#[allow(clippy::too_many_arguments)]
fn get_and_merge(
    history: &Path,
    symbol: Symbol,
    url: &str,
    from: NaiveDate,
    retry_wait: Duration,
    progress: &Progress,
    parts: &mut Vec<PathBuf>,
    refresh: bool,
) -> Result<bool, String> {
    let agent: ureq::Agent =
        ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(LONGEST)).build().into();
    let mut list = Vec::new();
    fetch(&agent, &mut list, &format!("{url}/{}", list_name(symbol)), None, retry_wait, progress, |_| ())?;
    let list =
        String::from_utf8(list).ok().and_then(|text| parse_list(&text)).ok_or("The list of files is damaged.")?;

    let path = history.join(symbol.file_name());
    let own = if path.exists() { ends(&path, symbol)? } else { None };
    let from = from.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp().max(0) as u32;
    let (from, missing) = missing(&list, if refresh { None } else { own }, from);
    if missing.is_empty() {
        return Ok(false);
    }

    let (mut done, total) = (0, missing.iter().map(|year| year.bytes).sum::<u64>());
    progress.begin(total.div_ceil(PIECE) as usize, 0);
    for year in &missing {
        let name = year.file_name(symbol);
        let part = history.join(format!("{name}.ready"));
        parts.push(part.clone());
        let mut file = File::create(&part).map_err(|e| at(&part, e))?;
        fetch(&agent, &mut file, &format!("{url}/{name}"), Some(year.bytes), retry_wait, progress, |bytes| {
            let pieces = u64::div_ceil(done, PIECE);
            done += bytes;
            for _ in pieces..done.div_ceil(PIECE) {
                progress.day_done(Instant::now());
            }
        })?;
    }
    progress.saving();
    for (year, part) in missing.iter().zip(parts.iter()) {
        let found = ends(part, symbol).map_err(|e| {
            // What is wrong can be a whole line of rubbish, which nobody wants to read in the window.
            eprintln!("{}", e.chars().take(300).collect::<String>());
            format!("The file of {} is damaged. {}", year.year, e.chars().take(220).collect::<String>())
        })?;
        if found != Some((year.first, year.last)) {
            return Err(format!("The file of {} is damaged.", year.year));
        }
        if progress.stopped() {
            return Err("stopped".into());
        }
    }
    if own.is_some() {
        // As with every other download, the file from before is kept.
        let previous = history.join(format!("{}_M1.previous.csv.gz", symbol.id));
        fs::copy(&path, &previous).map_err(|e| at(&previous, e))?;
    }
    // Mostly the new ones only follow after those that are here, or there are none here.
    let last = own.map(|(_, last)| last);
    if !refresh && own.is_none_or(|(first, _)| first <= from.saturating_add(CLOSED)) {
        append(&path, last, parts, from, symbol)?;
        return Ok(true);
    }
    let all = || {
        let here = own.map(|_| minutes(&path, symbol)).into_iter().flatten();
        let new = parts.clone().into_iter().flat_map(move |part| minutes(&part, symbol));
        both(here, new.filter(move |minute| minute.as_ref().map_or(true, |minute| minute.time >= from)))
    };
    download::write_safely(&path, all, symbol)?;
    Ok(true)
}

/// How many minutes it has, and them compressed.
type Piece = Result<(usize, Vec<u8>), String>;

/// Puts the minutes of the parts after the last one that is here. Compressing is what takes long, so what is here isn't
/// compressed again, and several parts are at once.
fn append(path: &Path, last: Option<u32>, parts: &[PathBuf], from: u32, symbol: Symbol) -> Result<(), String> {
    let next = Mutex::new(0..parts.len());
    let pieces: Vec<Mutex<Option<Piece>>> = parts.iter().map(|_| Mutex::new(None)).collect();
    let wanted = |time: u32| last.map_or(time >= from, |last| time > last);
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(1, |cores| cores.get().min(AT_ONCE)) {
            scope.spawn(|| {
                loop {
                    let Some(i) = next.lock().unwrap().next() else { break };
                    let mut count = 0;
                    let minutes = minutes(&parts[i], symbol).filter(|m| m.as_ref().map_or(true, |m| wanted(m.time)));
                    let minutes = minutes.inspect(|_| count += 1);
                    let piece = tv_core::write_part(Vec::new(), last.is_none() && i == 0, minutes, symbol.decimals);
                    *pieces[i].lock().unwrap() = Some(piece.map(|piece| (count, piece)).map_err(|e| e.to_string()));
                }
            });
        }
    });

    let new = path.with_extension("gz.ready");
    let write = || {
        let mut file = File::create(&new).map_err(|e| at(&new, e))?;
        if last.is_some() {
            let mut here = File::open(path).map_err(|e| at(path, e))?;
            std::io::copy(&mut here, &mut file).map_err(|e| at(&new, e))?;
        }
        let mut expected = if last.is_some() { count(path, symbol)? } else { 0 };
        for piece in &pieces {
            let (count, piece) = piece.lock().unwrap().take().expect("every part was compressed")?;
            expected += count;
            file.write_all(&piece).map_err(|e| at(&new, e))?;
        }
        file.sync_all().map_err(|e| at(&new, e))?;
        // Reading it back also checks the order.
        if count(&new, symbol)? != expected {
            return Err(format!("{} doesn't read back the same, so it isn't used", new.display()));
        }
        fs::rename(&new, path).map_err(|e| at(path, e))
    };
    let ended = write();
    if ended.is_err() {
        let _ = fs::remove_file(&new);
    }
    ended
}

/// How many minutes there are.
fn count(path: &Path, symbol: Symbol) -> Result<usize, String> {
    let mut count = 0;
    for minute in minutes(path, symbol) {
        minute.map_err(|e| format!("{}: {e}", path.display()))?;
        count += 1;
    }
    Ok(count)
}

/// The first and the last minute.
fn ends(path: &Path, symbol: Symbol) -> Result<Option<(u32, u32)>, String> {
    let mut ends = None;
    for minute in minutes(path, symbol) {
        let time = minute.map_err(|e| format!("{}: {e}", path.display()))?.time;
        ends = Some((ends.map_or(time, |(first, _)| first), time));
    }
    Ok(ends)
}

/// Where to begin, and the years to get from there on. If the prices here end before `from`, it begins where they end, so
/// that there is no gap.
fn missing(list: &[Year], own: Option<(u32, u32)>, from: u32) -> (u32, Vec<Year>) {
    let from = own.map_or(from, |(_, last)| from.min(last));
    let here = |year: &Year| {
        own.is_some_and(|(first, last)| first <= year.first.max(from.saturating_add(CLOSED)) && last >= year.last)
    };
    (from, list.iter().copied().filter(|year| year.last >= from && !here(year)).collect())
}

/// Two rows of minutes as one, in order. Of those that both have, it takes the new one.
fn both(
    here: impl Iterator<Item = Result<Minute, String>>,
    new: impl Iterator<Item = Result<Minute, String>>,
) -> impl Iterator<Item = Result<Minute, String>> {
    let (mut here, mut new) = (here.peekable(), new.peekable());
    std::iter::from_fn(move || {
        let (Some(Ok(a)), Some(Ok(b))) = (here.peek(), new.peek()) else {
            // One of them is at its end, or has a problem, which ends it all.
            return if matches!(here.peek(), Some(Err(_))) || new.peek().is_none() { here.next() } else { new.next() };
        };
        match a.time.cmp(&b.time) {
            std::cmp::Ordering::Less => here.next(),
            std::cmp::Ordering::Equal => {
                here.next();
                new.next()
            }
            std::cmp::Ordering::Greater => new.next(),
        }
    })
}

/// Gets one file. `size` is what the list says about it. `moved` is told how many bytes came.
fn fetch(
    agent: &ureq::Agent,
    file: &mut impl Write,
    url: &str,
    size: Option<u64>,
    retry_wait: Duration,
    progress: &Progress,
    mut moved: impl FnMut(u64),
) -> Result<(), String> {
    let (mut have, mut total) = (0, size);
    let (mut useless, mut wait) = (0, retry_wait);
    loop {
        let before = have;
        let problem = match go_on(agent, file, url, &mut have, &mut total, progress, &mut moved) {
            Ok(()) if progress.stopped() => return Err("stopped".into()),
            Ok(()) if total == Some(have) => return Ok(()),
            // The line can also drop after the last byte. There is nothing after that to ask for.
            Err(Problem::Passing(_)) if total == Some(have) => return Ok(()),
            Ok(()) => "The connection ended early.".to_string(),
            Err(Problem::Final(e)) => return Err(e),
            Err(Problem::Passing(e)) => e,
        };
        if have > before {
            (useless, wait) = (0, retry_wait);
        } else {
            useless += 1;
            if useless == ATTEMPTS {
                return Err(problem);
            }
        }
        download::rest(wait, &|| progress.stopped());
        if progress.stopped() {
            return Err("stopped".into());
        }
        wait *= 2;
    }
}

enum Problem {
    /// Trying again can help.
    Passing(String),
    Final(String),
}

/// Asks for everything after the first `have` bytes, and writes what comes.
fn go_on(
    agent: &ureq::Agent,
    file: &mut impl Write,
    url: &str,
    have: &mut u64,
    total: &mut Option<u64>,
    progress: &Progress,
    moved: &mut impl FnMut(u64),
) -> Result<(), Problem> {
    let lost = |e: String| Problem::Passing(format!("Connection problem: {e}."));
    let request = agent.get(url).header("range", format!("bytes={have}-")).header("accept-encoding", "identity");
    let mut reply = request.call().map_err(|e| lost(e.to_string()))?;
    match reply.status().as_u16() {
        206 => {}
        status @ (408 | 429 | 500..) => return Err(Problem::Passing(format!("GitHub answered {status}."))),
        status => return Err(Problem::Final(format!("GitHub answered {status}."))),
    }
    // Like "bytes 100-199/5000".
    let range = reply.headers().get("content-range").and_then(|v| v.to_str().ok()?.strip_prefix("bytes "));
    let size = range.and_then(|range| range.strip_prefix(&format!("{have}-"))?.split_once('/')?.1.parse::<u64>().ok());
    let size = size.ok_or_else(|| Problem::Final("GitHub sent another part than the one asked for.".into()))?;
    match *total {
        None => *total = Some(size),
        Some(total) if total != size => {
            return Err(Problem::Final("A newer file is just being uploaded. Try again in a few minutes.".into()));
        }
        Some(_) => {}
    }
    let mut body = reply.body_mut().as_reader();
    let mut buffer = [0; 1 << 16];
    while !progress.stopped() {
        let count = body.read(&mut buffer).map_err(|e| lost(e.to_string()))?;
        if count == 0 {
            break;
        }
        file.write_all(&buffer[..count]).map_err(|e| Problem::Final(format!("Can't save the file: {e}.")))?;
        *have += count as u64;
        moved(count as u64);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u32 = 86400;

    fn list() -> Vec<Year> {
        let year = |year, first, last| Year { year, bytes: 1, count: 1, first: first * DAY, last: last * DAY };
        vec![year(2020, 1, 360), year(2021, 366, 725), year(2022, 731, 1000)]
    }

    fn years(own: Option<(u32, u32)>, from: u32) -> (u32, Vec<i32>) {
        let (from, years) = missing(&list(), own.map(|(a, b)| (a * DAY, b * DAY)), from * DAY);
        (from / DAY, years.iter().map(|year| year.year).collect())
    }

    #[test]
    fn only_missing_years_are_fetched() {
        assert_eq!(years(None, 0), (0, vec![2020, 2021, 2022]));
        assert_eq!(years(None, 700), (700, vec![2021, 2022]));
        assert_eq!(years(None, 728), (728, vec![2022]), "a year that ended before isn't needed");
        assert_eq!(years(Some((1, 1000)), 0), (0, vec![]));
        assert_eq!(years(Some((1, 990)), 0), (0, vec![2022]), "only the newest one for an update");
        assert_eq!(years(Some((703, 1000)), 700), (700, vec![]), "it began on a holiday");
        assert_eq!(years(Some((800, 1010)), 700), (700, vec![2021, 2022]));
        assert_eq!(years(Some((1, 1010)), 700), (700, vec![]), "newer than the files");
    }

    #[test]
    fn old_prices_leave_no_gap() {
        assert_eq!(years(Some((1, 300)), 900), (300, vec![2020, 2021, 2022]));
    }

    #[test]
    fn a_damaged_list_is_noticed() {
        let text: String = list().iter().map(Year::line).collect();
        assert_eq!(parse_list(&text), Some(list()));
        for wrong in ["", "<html>", "2020 1 1 5 4\n", "2020 1 1 5 6 7\n", "2020 1 1 5 9\n2021 1 1 9 12\n"] {
            assert_eq!(parse_list(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn two_rows_become_one() {
        let minute = |time, volume| Ok(Minute { time, bid: [1; 4], ask: [1; 4], volume });
        let here = [1, 2, 3, 7].map(|time| minute(time, 0));
        let new = [2, 4, 5].map(|time| minute(time, 9));
        let all: Vec<_> = both(here.into_iter(), new.into_iter()).map(|m| m.map(|m| (m.time, m.volume))).collect();
        assert_eq!(all, [(1, 0), (2, 9), (3, 0), (4, 9), (5, 9), (7, 0)].map(Ok));
        let broken = [minute(1, 0), Err("broken".to_string())];
        let mut all = both([minute(0, 0)].into_iter(), broken.into_iter());
        assert!(all.any(|m| m.is_err()));
    }

    #[test]
    fn a_line_that_drops_after_the_last_byte_is_no_problem() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let mut asked = 0;
            // The end of the reply never comes, and there is no part after the last byte.
            for reply in [
                "206 Partial Content\r\ncontent-range: bytes 0-4/5\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n",
                "416 Range Not Satisfiable\r\ncontent-length: 0\r\n\r\n",
            ] {
                let (mut line, _) = listener.accept().unwrap();
                let mut request = [0; 2000];
                if line.read(&mut request).unwrap() == 0 {
                    break;
                }
                asked += 1;
                line.write_all(format!("HTTP/1.1 {reply}").as_bytes()).unwrap();
            }
            asked
        });
        let (agent, mut file) = (ureq::Agent::new_with_defaults(), Vec::new());
        let ended = fetch(&agent, &mut file, &url, Some(5), Duration::ZERO, &Progress::default(), |_| ());
        // Nothing asks again, so this only lets the thread end.
        let _ = std::net::TcpStream::connect(url.trim_start_matches("http://").trim_end_matches("/file"));
        assert_eq!((ended, &file[..]), (Ok(()), &b"hello"[..]));
        assert_eq!(asked.join().unwrap(), 1);
    }

    #[test]
    fn what_a_closed_app_left_is_cleaned_up() {
        let folder = std::env::temp_dir().join(format!("chronex-left-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let mine = ["EUR_USD_2020.csv.gz.ready", "EUR_USD_M1.csv.gz.ready"];
        let others = ["EUR_USD_M1.previous.csv.gz", "XAU_USD_2020.csv.gz.ready"];
        for name in mine.iter().chain(&others) {
            fs::write(folder.join(name), "").unwrap();
        }
        let symbol = *tv_core::SYMBOLS.iter().find(|symbol| symbol.id == SYMBOL).unwrap();
        let day = NaiveDate::from_ymd_opt(2020, 1, 1).unwrap();
        // Nobody listens there.
        assert!(run(&folder, symbol, "http://127.0.0.1:1", day, Duration::ZERO, &Progress::default(), false).is_err());
        assert!(mine.iter().all(|name| !folder.join(name).exists()));
        assert!(others.iter().all(|name| folder.join(name).exists()));
        fs::remove_dir_all(&folder).unwrap();
    }
}
