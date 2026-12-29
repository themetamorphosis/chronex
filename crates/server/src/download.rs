//! Fills missing days in the history files from Dukascopy.
//!
//! Each finished day is saved in `data/history/partial/`, so a stopped download continues where it was.
//! The history file itself is only replaced once every day is there and the new file has been read back.
//! Two exceptions: if only holiday-sized gaps are left among the old days, they don't hold back the newest ones.
//! And after a stop, the finished days that join on to the others are put in, so that they can be used.
//! Old days without prices are noted in `{symbol}.empty-days`, and only asked for again with `from`.
//! `Progress` is for who watches it from outside: how far it is, and a way to stop it.

use std::{
    collections::{HashSet, VecDeque},
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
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
/// A day without prices this many days back stays without. A newer one may just not be published yet.
const FINAL_AFTER: u64 = 7;
/// Where a new file begins, if nobody says.
const FIRST_DAY: NaiveDate = NaiveDate::from_ymd_opt(2024, 1, 1).unwrap();
/// The time left is worked out from this much of the past, and never from less than `SHORTEST`.
const WINDOW: Duration = Duration::from_secs(60);
const SHORTEST: Duration = Duration::from_secs(3);
const FEWEST: usize = 5;

pub struct Settings {
    pub source: String,
    /// First day to download, if earlier than the first one in the file.
    pub from: Option<NaiveDate>,
    /// For long downloads: one request at a time with this long between them, and far more patience.
    pub pause: Option<Duration>,
    /// Waits out refusals too, but starts fast and only slows down after one.
    pub wait_out: bool,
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

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum Stage {
    /// Finding out which days are missing.
    #[default]
    Looking,
    Fetching,
    /// Putting the new days into the price files.
    Saving,
}

#[derive(Default)]
pub struct Progress {
    stop: AtomicBool,
    changed: AtomicBool,
    seen: Mutex<Seen>,
    /// How often it was slowed down, and when for the last time.
    slowed: Mutex<(u32, Option<Instant>)>,
}

#[derive(Default)]
struct Seen {
    stage: Stage,
    /// Days of all symbols together.
    total: usize,
    done: usize,
    waiting: usize,
    reset_marks: bool,
    /// How many were done when, of the last `WINDOW`.
    marks: VecDeque<(Instant, usize)>,
}

/// What a watcher is told.
#[derive(Debug, PartialEq)]
pub struct Report {
    pub stage: Stage,
    /// From 0 to 1.
    pub share: f64,
    /// How long the fetching still takes, once that is known.
    pub left: Option<Duration>,
    /// The source refused, and is left alone for a while.
    pub waiting: bool,
}

impl Progress {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    /// Whether a price file was replaced.
    pub fn changed(&self) -> bool {
        self.changed.load(Ordering::Relaxed)
    }

    pub fn saving(&self) {
        self.seen().stage = Stage::Saving;
    }

    pub fn report(&self) -> Report {
        self.report_at(Instant::now())
    }

    fn report_at(&self, now: Instant) -> Report {
        let seen = self.seen();
        let left = match seen.marks.front() {
            Some(&(since, before))
                if seen.stage == Stage::Fetching && seen.waiting == 0 && seen.done >= before + FEWEST =>
            {
                let took = now - since;
                let each = took.as_secs_f64() / (seen.done - before) as f64;
                (took >= SHORTEST).then(|| Duration::from_secs_f64(each * (seen.total - seen.done) as f64))
            }
            _ => None,
        };
        let share = match seen.stage {
            Stage::Looking => 0.0,
            Stage::Saving => 1.0,
            Stage::Fetching => seen.done as f64 / seen.total.max(1) as f64,
        };
        Report { stage: seen.stage, share, left, waiting: seen.waiting > 0 }
    }

    fn seen(&self) -> MutexGuard<'_, Seen> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn begin(&self, total: usize, done: usize) {
        *self.seen() =
            Seen { stage: Stage::Fetching, total, done, marks: [(Instant::now(), done)].into(), ..Seen::default() };
    }

    pub fn day_done(&self, now: Instant) {
        let mut seen = self.seen();
        // The time of a break says nothing about the days that follow.
        if std::mem::take(&mut seen.reset_marks) {
            let done = seen.done;
            seen.marks = [(now, done)].into();
        }
        seen.done += 1;
        let done = seen.done;
        seen.marks.push_back((now, done));
        while seen.marks.len() > 2 && now - seen.marks[1].0 >= WINDOW {
            seen.marks.pop_front();
        }
    }

    fn resumed(&self) {
        let mut seen = self.seen();
        seen.waiting -= 1;
        seen.reset_marks = true;
    }

    /// All requests of a moment are refused together, which counts once.
    fn slow_down(&self, apart: Duration) {
        self.seen().waiting += 1;
        let mut slowed = self.slowed.lock().unwrap_or_else(PoisonError::into_inner);
        if slowed.1.is_none_or(|last| last.elapsed() > apart) {
            *slowed = (slowed.0 + 1, Some(Instant::now()));
        }
    }

    fn slowed(&self) -> u32 {
        self.slowed.lock().unwrap_or_else(PoisonError::into_inner).0
    }
}

/// Nobody else changes the price files for as long as this is kept.
pub fn lock(history: &Path) -> Result<File, String> {
    fs::create_dir_all(history).map_err(|e| format!("{}: {e}", history.display()))?;
    let path = history.join(".download.lock");
    let lock = File::create(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    lock.try_lock().map_err(|_| "another download is already running")?;
    Ok(lock)
}

pub fn run(history: &Path, symbols: &[Symbol], settings: &Settings, progress: &Progress) -> Result<(), String> {
    let _lock = lock(history)?;
    let named = |symbol: Symbol| move |e: String| format!("{}: {e}", symbol.name);

    let mut jobs = Vec::new();
    for &symbol in symbols {
        jobs.extend(Job::find(history, symbol, settings).map_err(named(symbol))?);
    }
    let (total, todo) = jobs.iter().fold((0, 0), |(a, b), job| (a + job.missing.len(), b + job.todo.len()));
    progress.begin(total, total - todo);
    // The newest days of all symbols first, so that trouble with old ones can't keep them out.
    let mut problem = None;
    'all: for newest in [true, false] {
        for job in &mut jobs {
            if let Err(e) = job.fetch(newest, settings, progress) {
                problem = Some((job.symbol, e));
                break 'all;
            }
        }
    }
    progress.saving();
    // What is complete is saved, even if something else failed.
    for job in jobs {
        job.remember_empty(history).map_err(named(job.symbol))?;
        let (older, newest) = job.missing.split_at(job.older);
        let days = if job.older_done && job.newest_done {
            job.missing.clone()
        } else if progress.stopped() {
            job.finished()
        } else if job.newest_done && !newest.is_empty() && check_empty_days(older, older).is_ok() {
            if let Some((symbol, e)) = &mut problem
                && symbol.id == job.symbol.id
            {
                *e = e.replace("The price file was not changed.", "Only the newest days are in the price file.");
            }
            newest.to_vec()
        } else {
            continue;
        };
        if job.save(history, &days).map_err(named(job.symbol))? {
            progress.changed.store(true, Ordering::Relaxed);
        }
    }
    if let Some((symbol, e)) = problem {
        return Err(named(symbol)(e));
    }
    println!("Done.");
    Ok(())
}

/// The missing days of one symbol.
struct Job {
    symbol: Symbol,
    partial: PathBuf,
    missing: Vec<NaiveDate>,
    /// Those that aren't saved yet.
    todo: Vec<NaiveDate>,
    /// How many of the missing days come before the last one in the file, or all if there is no file yet. The others
    /// are the newest.
    older: usize,
    older_done: bool,
    newest_done: bool,
    /// Days without trading, as far as fetched.
    empty: Vec<NaiveDate>,
}

impl Job {
    /// `None` if nothing is missing.
    fn find(history: &Path, symbol: Symbol, settings: &Settings) -> Result<Option<Job>, String> {
        let old = old_minutes(history, symbol)?;
        let mut missing = missing_days(&old, settings.from, settings.until);
        // Asking from a day on means asking again.
        if settings.from.is_none() {
            let known = empty_days(history, symbol)?;
            missing.retain(|day| !known.contains(day));
        }
        if missing.is_empty() {
            println!("{}: nothing missing up to {}", symbol.name, settings.until);
            return Ok(None);
        }
        let partial = history.join("partial").join(symbol.id);
        fs::create_dir_all(&partial).map_err(|e| format!("{}: {e}", partial.display()))?;
        let last = old.last().map(|m| date(m.time));
        let older = missing.partition_point(|day| last.is_none_or(|last| *day < last));
        let newest_done = older == missing.len();
        let mut job =
            Job { symbol, partial, missing, todo: vec![], older, older_done: older == 0, newest_done, empty: vec![] };
        job.todo = job.missing.iter().copied().filter(|&day| job.saved(day).is_none()).collect();
        let saved = job.missing.len() - job.todo.len();
        println!("{}: {} days missing, {saved} already saved", symbol.name, job.missing.len());
        Ok(Some(job))
    }

    fn day_file(&self, day: NaiveDate) -> PathBuf {
        self.partial.join(format!("{day}.csv.gz"))
    }

    /// A saved day that can't be read is downloaded again.
    fn saved(&self, day: NaiveDate) -> Option<Vec<Minute>> {
        let minutes = crate::load(&self.day_file(day), self.symbol).ok()?;
        (!minutes.is_empty() && minutes.iter().all(|m| date(m.time) == day)).then_some(minutes)
    }

    /// The finished days that leave no gap to the prices in the file, or up to the last day if there is no file yet.
    fn finished(&self) -> Vec<NaiveDate> {
        let done = |day: &&NaiveDate| self.empty.contains(day) || self.saved(**day).is_some();
        let (older, newest) = self.missing.split_at(self.older);
        let before = &older[older.len() - older.iter().rev().take_while(done).count()..];
        let after = &newest[..newest.iter().take_while(done).count()];
        let days = [before, after].concat();
        if check_empty_days(&self.empty, &days).is_ok() { days } else { vec![] }
    }

    /// Fetches the newest days, or the older ones. Always those next to the prices that are there first, so that
    /// they join on when it is stopped.
    fn fetch(&mut self, newest: bool, settings: &Settings, progress: &Progress) -> Result<(), String> {
        if if newest { self.newest_done } else { self.older_done } {
            return Ok(());
        }
        let first = self.missing.get(self.older).copied();
        let mut days: Vec<_> =
            self.todo.iter().copied().filter(|&day| first.is_some_and(|first| day >= first) == newest).collect();
        if !newest {
            days.reverse();
        }
        let (empty, fetched) = fetch_all(&days, self.symbol, settings, progress, |day, minutes| {
            write_safely(&self.day_file(day), || minutes.iter().map(|m| Ok(*m)), self.symbol).map(|_| ())
        });
        self.empty.extend(empty);
        self.empty.sort();
        fetched?;
        check_empty_days(&self.empty, &self.missing)?;
        *if newest { &mut self.newest_done } else { &mut self.older_done } = true;
        Ok(())
    }

    /// Notes the old days without trading, unless there are so many in a row that the source can't be trusted.
    fn remember_empty(&self, history: &Path) -> Result<(), String> {
        let latest = Utc::now().date_naive() - Days::new(FINAL_AFTER);
        let found: Vec<_> = self.empty.iter().copied().filter(|day| *day < latest).collect();
        if found.is_empty() || check_empty_days(&self.empty, &self.missing).is_err() {
            return Ok(());
        }
        let mut all = empty_days(history, self.symbol)?;
        all.extend(found);
        all.sort();
        all.dedup();
        let path = empty_path(history, self.symbol);
        let new = path.with_extension("new");
        let text: String = all.iter().map(|day| format!("{day}\n")).collect();
        fs::write(&new, text).and_then(|_| fs::rename(&new, &path)).map_err(|e| format!("{}: {e}", path.display()))
    }

    /// Puts these days into the price file. Tells whether it was replaced.
    fn save(&self, history: &Path, days: &[NaiveDate]) -> Result<bool, String> {
        let symbol = self.symbol;
        let (empty, new): (Vec<NaiveDate>, Vec<NaiveDate>) = days.iter().partition(|day| self.empty.contains(day));
        let mut added = 0;
        if !new.is_empty() {
            let old = old_minutes(history, symbol)?;
            if !old.is_empty() {
                // Keeps the file from before this download, in case the new prices turn out to be wrong.
                let previous = history.join(format!("{}_M1.previous.csv.gz", symbol.id));
                write_safely(&previous, || old.iter().map(|m| Ok(*m)), symbol)?;
            }
            let path = history.join(symbol.file_name());
            added = write_safely(&path, || merged(&old, &new, |day| self.saved(day)), symbol)? - old.len();
            for file in new.iter().map(|day| self.day_file(*day)) {
                fs::remove_file(&file).map_err(|e| format!("{}: {e}", file.display()))?;
            }
        }
        println!("{}: added {added} minutes on {} days", symbol.name, new.len());
        if !empty.is_empty() {
            let days: Vec<_> = empty.iter().map(NaiveDate::to_string).collect();
            println!("{}: no prices for {} (holiday, or not published yet)", symbol.name, days.join(", "));
        }
        Ok(!new.is_empty())
    }
}

fn empty_path(history: &Path, symbol: Symbol) -> PathBuf {
    history.join(format!("{}.empty-days", symbol.id))
}

/// The days noted as without trading. A line that isn't a date is left out, so that day is asked for again.
fn empty_days(history: &Path, symbol: Symbol) -> Result<Vec<NaiveDate>, String> {
    let path = empty_path(history, symbol);
    match fs::read_to_string(&path) {
        Ok(text) => Ok(text.lines().filter_map(|line| line.parse().ok()).collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// What the price file has. Nothing if there is no file yet, but a file without prices is a mistake.
fn old_minutes(history: &Path, symbol: Symbol) -> Result<Vec<Minute>, String> {
    let path = history.join(symbol.file_name());
    if !path.try_exists().map_err(|e| format!("{}: {e}", path.display()))? {
        return Ok(vec![]);
    }
    let old = crate::load(&path, symbol)?;
    if old.is_empty() { Err("the file has no prices in it".into()) } else { Ok(old) }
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
fn missing_days(minutes: &[Minute], from: Option<NaiveDate>, until: NaiveDate) -> Vec<NaiveDate> {
    let first = minutes.first().map(|m| date(m.time));
    let first = first.into_iter().chain(from).min().unwrap_or(FIRST_DAY);
    let have: HashSet<_> = minutes.iter().map(|m| m.time / 86400).collect();
    let number = |day: NaiveDate| (day.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() / 86400) as u32;
    first
        .iter_days()
        .take_while(|day| *day <= until)
        .filter(|day| day.weekday() != Weekday::Sat && !have.contains(&number(*day)))
        .collect()
}

/// Downloads the days, a few at once, and saves each one as soon as it's complete.
/// Returns the days without trading that were found, also after a failure. If one day fails for good, the rest
/// isn't started.
fn fetch_all(
    days: &[NaiveDate],
    symbol: Symbol,
    settings: &Settings,
    progress: &Progress,
    save: impl Fn(NaiveDate, &[Minute]) -> Result<(), String> + Sync,
) -> (Vec<NaiveDate>, Result<(), String>) {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into();
    let queue = Mutex::new(days.iter());
    let failed = AtomicBool::new(false);
    let stop = || failed.load(Ordering::Relaxed) || progress.stopped();
    let empty = Mutex::new(Vec::new());
    let problem = Mutex::new(None);
    let done = Mutex::new(0usize);

    std::thread::scope(|scope| {
        for number in 0..if settings.pause.is_some() { 1 } else { AT_ONCE } {
            let (queue, empty, problem, done, failed, save, agent) =
                (&queue, &empty, &problem, &done, &failed, &save, &agent);
            scope.spawn(move || {
                // Every refusal leaves half as many at once.
                while !stop() && number < (AT_ONCE >> progress.slowed().min(8)).max(1) {
                    let Some(&day) = queue.lock().unwrap().next() else { break };
                    let result = fetch_day(agent, symbol, day, settings, progress, &stop).and_then(|minutes| {
                        if minutes.is_empty() {
                            empty.lock().unwrap().push(day);
                            return Ok(());
                        }
                        save(day, &minutes)
                    });
                    if let Err(e) = result {
                        failed.store(true, Ordering::Relaxed);
                        problem.lock().unwrap().get_or_insert(format!("{day}: {e}"));
                        break;
                    }
                    progress.day_done(Instant::now());
                    let mut done = done.lock().unwrap();
                    *done += 1;
                    if (*done).is_multiple_of(20) || *done == days.len() {
                        println!("{}: {done} of {} days", symbol.name, days.len());
                    }
                }
            });
        }
    });

    let mut empty = empty.into_inner().unwrap();
    empty.sort();
    let ended = if progress.stopped() {
        Err("stopped. Finished days are saved.".into())
    } else if let Some(e) = problem.into_inner().unwrap() {
        Err(format!(
            "stopped after {} of {} days. {e}\nThe price file was not changed. Finished days are saved; run the same command again to continue.",
            done.into_inner().unwrap(),
            days.len(),
        ))
    } else {
        Ok(())
    };
    (empty, ended)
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
    progress: &Progress,
    stop: &impl Fn() -> bool,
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
        with_retries(settings, progress, stop, || {
            rest(settings.pause.unwrap_or(settings.retry_wait * progress.slowed().min(2)), stop);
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
    settings: &Settings,
    progress: &Progress,
    stop: &impl Fn() -> bool,
    mut attempt: impl FnMut() -> Result<T, Problem>,
) -> Result<T, String> {
    let first_wait = settings.retry_wait;
    let mut wait = first_wait;
    for number in 1.. {
        let problem = match attempt() {
            Ok(value) => return Ok(value),
            Err(problem) => problem,
        };
        let patient = settings.pause.is_some() || settings.wait_out && problem.refused;
        if number >= if patient { PATIENT_ATTEMPTS } else { ATTEMPTS } || stop() {
            return Err(format!("{} (tried {number} times)", problem.text));
        }
        let mut this_wait = wait.max(problem.wait.unwrap_or_default());
        wait *= 2;
        if patient {
            // A refusal isn't over in a second, so start with a minute's worth.
            if problem.refused {
                this_wait = this_wait.max(first_wait * 60);
                progress.slow_down(first_wait * 30);
            }
            wait = wait.min(first_wait * LONGEST_WAIT);
            println!("Waiting {:.0} seconds: {}", this_wait.as_secs_f64(), problem.text);
        }
        rest(this_wait, stop);
        if patient && problem.refused {
            progress.resumed();
        }
        if stop() {
            return Err(problem.text);
        }
    }
    unreachable!()
}

/// Sleeps, but not on after a stop.
pub fn rest(time: Duration, stop: &impl Fn() -> bool) {
    let end = Instant::now() + time;
    while !stop() {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        std::thread::sleep(left.min(Duration::from_millis(100)));
    }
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
            // Some answers are whole web pages, which nobody wants to read here.
            let message = if message.starts_with('<') { String::new() } else { format!(": {}", message.trim()) };
            let text = format!("the source answered {status}{message}");
            // When it has had enough of somebody it also says 503.
            Err(Problem { text, wait, refused: matches!(status, 429 | 503) })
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
pub fn write_safely<I>(path: &Path, minutes: impl Fn() -> I, symbol: Symbol) -> Result<usize, String>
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
    // Windows can't open a folder like a file, and needs no such call.
    #[cfg(unix)]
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
            wait_out: false,
            until: date(all[all.len() - 1].time),
            retry_wait: Duration::ZERO,
        };
        let once = size_of_val(&old[..]);
        let most = crate::memory::most(|| run(&history, &[symbol], &settings, &Progress::default()).unwrap());
        assert!(crate::load(&path, symbol).unwrap() == all);
        fs::remove_dir_all(&history).unwrap();
        // Reading makes room for up to twice as many while it doesn't know how many there are.
        assert!(most < once * 5 / 2, "{most} bytes for {once} bytes of minutes");
    }

    #[test]
    fn the_time_left_comes_from_the_last_minute() {
        let progress = Progress::default();
        assert_eq!(progress.report().stage, Stage::Looking);
        progress.begin(1000, 100);
        let start = progress.seen().marks[0].0;
        let at = |seconds: f64| start + Duration::from_secs_f64(seconds);
        let left = |seconds| progress.report_at(at(seconds)).left.map(|left| left.as_secs_f64().round());
        // Not a guess from too little.
        progress.day_done(at(0.5));
        assert_eq!((progress.report_at(at(0.5)).share, left(0.5)), (0.101, None));
        // 2 a second for 100 seconds.
        (2..=200).for_each(|i| progress.day_done(at(i as f64 / 2.0)));
        assert_eq!((progress.report_at(at(100.0)).share, left(100.0)), (0.3, Some(350.0)));
        // Then 1 a second: after a minute only that counts.
        (1..=61).for_each(|i| progress.day_done(at(100.0 + i as f64)));
        assert_eq!(left(161.0), Some(639.0));
        // Nothing comes any more, so it takes longer.
        assert!(left(191.0) > Some(900.0));
        // During a break nobody knows, and afterwards it doesn't count.
        progress.slow_down(Duration::ZERO);
        assert_eq!((progress.report_at(at(200.0)).waiting, left(200.0)), (true, None));
        progress.day_done(at(201.0));
        assert!(progress.report_at(at(202.0)).waiting);
        progress.resumed();
        (0..=10).for_each(|i| progress.day_done(at(300.0 + i as f64)));
        assert_eq!((progress.report_at(at(310.0)).waiting, left(310.0)), (false, Some(570.0)));
    }

    #[test]
    fn after_a_stop_only_days_that_join_on_are_used() {
        let history = std::env::temp_dir().join(format!("chronex-stopped-{}", std::process::id()));
        let minute = |text: &str| Minute {
            time: day(text).and_hms_opt(12, 0, 0).unwrap().and_utc().timestamp() as u32,
            bid: [110000; 4],
            ask: [110010; 4],
            volume: 1,
        };
        let settings = Settings {
            source: String::new(),
            from: Some(day("2024-03-04")),
            pause: None,
            wait_out: true,
            until: day("2024-03-15"),
            retry_wait: Duration::ZERO,
        };
        let job = |saved: &[&str], empty: &[&str]| {
            let mut job = Job::find(&history, tv_core::SYMBOLS[0], &settings).unwrap().unwrap();
            for text in saved {
                write_safely(&job.day_file(day(text)), || [Ok(minute(text))].into_iter(), job.symbol).unwrap();
            }
            job.empty = empty.iter().map(|text| day(text)).collect();
            job
        };
        let days = |all: &[&str]| all.iter().map(|text| day(text)).collect::<Vec<_>>();
        fs::create_dir_all(&history).unwrap();

        // No file yet: back from the last day, up to the first one that is missing.
        assert_eq!(job(&["2024-03-05", "2024-03-14"], &[]).finished(), []);
        let joined = days(&["2024-03-13", "2024-03-14", "2024-03-15"]);
        assert_eq!(job(&["2024-03-13"], &["2024-03-15"]).finished(), joined);

        // On both sides of what is there.
        let path = history.join(tv_core::SYMBOLS[0].file_name());
        write_safely(
            &path,
            || ["2024-03-11", "2024-03-12"].map(|text| Ok(minute(text))).into_iter(),
            tv_core::SYMBOLS[0],
        )
        .unwrap();
        let both = days(&["2024-03-10", "2024-03-13", "2024-03-14"]);
        assert_eq!(job(&["2024-03-10"], &[]).finished(), both);
        fs::remove_dir_all(history).unwrap();
    }

    #[test]
    fn a_new_file_begins_where_asked() {
        let days = |from| missing_days(&[], from, day("2024-01-08"));
        assert_eq!(days(None)[0], FIRST_DAY);
        assert_eq!(days(Some(day("2024-01-05"))), [day("2024-01-05"), day("2024-01-07"), day("2024-01-08")]);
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
