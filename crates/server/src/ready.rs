//! Gets the ready-made price file in one piece, for a new copy of the app or for the days that were added to it.
//!
//! A line that drops or is slow goes on from the last byte. The file is read as a whole before it is put in place.

use std::{
    fs::{self, File},
    io::{Read, Write},
    path::Path,
    time::{Duration, Instant},
};

use tv_core::{Minute, Symbol};

use crate::download::{self, Progress};

pub const URL: &str = "https://github.com/themetamorphosis/chronex/releases/download/eurusd-ready/EUR_USD_M1.csv.gz";
/// The pair that there is a file for.
pub const SYMBOL: &str = "EUR_USD";
/// The bar moves on by this many bytes.
const PIECE: u64 = 1 << 18;
/// One request. A slow line needs several, so that a dead one is noticed.
const LONGEST: Duration = Duration::from_secs(60);
/// This many in a row that bring nothing.
const ATTEMPTS: u32 = 6;

/// Tells whether there are new prices. What is there already and not in the file stays.
pub fn run(
    history: &Path,
    symbol: Symbol,
    url: &str,
    retry_wait: Duration,
    progress: &Progress,
) -> Result<bool, String> {
    let _lock = download::lock(history)?;
    let part = history.join(format!("{}.ready", symbol.file_name()));
    let work = || {
        let mut file = File::create(&part).map_err(|e| at(&part, e))?;
        fetch(&mut file, url, retry_wait, progress)?;
        progress.saving();
        file.sync_all().map_err(|e| at(&part, e))?;
        drop(file);
        put_in_place(history, &part, symbol, progress)
    };
    let ended = work();
    // After it was moved there is nothing left to remove.
    let _ = fs::remove_file(&part);
    ended
}

fn at(path: &Path, e: std::io::Error) -> String {
    format!("{}: {e}", path.display())
}

/// One minute after the other, because all of them together are hundreds of megabytes.
fn minutes(path: &Path, symbol: Symbol) -> Box<dyn Iterator<Item = Result<Minute, String>>> {
    let stream = File::open(path).map_err(|e| at(path, e)).and_then(|file| tv_core::stream(file, symbol.decimals));
    match stream {
        Ok(stream) => Box::new(stream),
        Err(e) => Box::new(std::iter::once(Err(e))),
    }
}

fn put_in_place(history: &Path, part: &Path, symbol: Symbol, progress: &Progress) -> Result<bool, String> {
    let mut ends = None;
    for minute in minutes(part, symbol) {
        // What is wrong can be a whole line of rubbish, which nobody wants to read in the window.
        let minute = minute.map_err(|e| {
            eprintln!("{}", e.chars().take(300).collect::<String>());
            "The file is damaged."
        })?;
        ends = Some((ends.map_or(minute.time, |(first, _)| first), minute.time));
    }
    let (first, last) = ends.ok_or("The file has no prices in it.")?;
    let path = history.join(symbol.file_name());
    let (mut before, mut after, mut own) = (vec![], vec![], None);
    if path.exists() {
        for minute in minutes(&path, symbol) {
            let minute = minute.map_err(|e| format!("{}: {e}", path.display()))?;
            own = Some((own.map_or(minute.time, |(first, _)| first), minute.time));
            if minute.time < first {
                before.push(minute);
            } else if minute.time > last {
                after.push(minute);
            }
        }
    }
    if progress.stopped() {
        return Err("stopped".into());
    }
    if let Some((own_first, own_last)) = own {
        if own_first <= first && own_last >= last {
            return Ok(false);
        }
        // As with every other download, the file from before is kept.
        let previous = history.join(format!("{}_M1.previous.csv.gz", symbol.id));
        fs::copy(&path, &previous).map_err(|e| at(&previous, e))?;
    }
    if before.is_empty() && after.is_empty() {
        fs::rename(part, &path).map_err(|e| at(&path, e))?;
    } else {
        let all = || before.iter().map(|m| Ok(*m)).chain(minutes(part, symbol)).chain(after.iter().map(|m| Ok(*m)));
        download::write_safely(&path, all, symbol)?;
    }
    Ok(true)
}

fn fetch(file: &mut File, url: &str, retry_wait: Duration, progress: &Progress) -> Result<(), String> {
    let agent: ureq::Agent =
        ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(LONGEST)).build().into();
    let (mut have, mut total) = (0, None);
    let (mut useless, mut wait) = (0, retry_wait);
    loop {
        let before = have;
        let problem = match go_on(&agent, file, url, &mut have, &mut total, progress) {
            Ok(()) if progress.stopped() => return Err("stopped".into()),
            Ok(()) if total == Some(have) => return Ok(()),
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
    file: &mut File,
    url: &str,
    have: &mut u64,
    total: &mut Option<u64>,
    progress: &Progress,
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
        None => {
            *total = Some(size);
            progress.begin(size.div_ceil(PIECE) as usize, 0);
        }
        Some(total) if total != size => {
            return Err(Problem::Final("The file was replaced meanwhile. Try again.".into()));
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
        let pieces = have.div_ceil(PIECE);
        *have += count as u64;
        for _ in pieces..have.div_ceil(PIECE) {
            progress.day_done(Instant::now());
        }
    }
    Ok(())
}
