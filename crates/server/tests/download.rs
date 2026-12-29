//! Runs the real program against a stand-in for Dukascopy that can misbehave.

use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
    time::{Duration, Instant},
};

use tv_core::{Minute, market_open};

const DAY: u32 = 86400;
/// Monday 4 March 2024. The month includes the New York clock change.
const FIRST: u32 = 1_709_510_400;
const LAST_DATE: &str = "2024-04-05";
const DAYS: u32 = 33;

fn all_minutes() -> Vec<Minute> {
    (0..DAYS * 1440)
        .map(|i| (i as i32, FIRST + i * 60))
        .filter(|&(_, time)| market_open("EUR_USD", time))
        .map(|(i, time)| {
            let p = 108000 + (i * 37) % 911;
            Minute { time, bid: [p, p + 9, p - 8, p + 3], ask: [p + 5, p + 15, p - 2, p + 8], volume: 1000 + i as u32 }
        })
        .collect()
}

#[derive(Default)]
struct Source {
    files: HashMap<String, Vec<u8>>,
    /// Every path asked for, in order.
    asked: Mutex<Vec<String>>,
    now: AtomicUsize,
    most_at_once: AtomicUsize,
    /// The first times each file is asked for, something goes wrong.
    flaky: bool,
    /// After this many requests every answer is 429.
    refuse_after: Option<usize>,
    /// This many requests are answered with 429 before the source behaves.
    refuse_first: usize,
    delay: Duration,
}

impl Source {
    fn new() -> Source {
        let mut files = HashMap::new();
        let minutes = all_minutes();
        for day in 0..DAYS {
            let midnight = FIRST + day * DAY;
            let date = chrono::DateTime::from_timestamp(midnight as i64, 0).unwrap();
            let (mut bid, mut ask) = (Vec::new(), Vec::new());
            for m in minutes.iter().filter(|m| m.time / DAY == midnight / DAY) {
                for (side, p, volume) in [(&mut bid, m.bid, m.volume as f32 / 1000.0), (&mut ask, m.ask, 0.0)] {
                    side.extend((m.time - midnight).to_be_bytes());
                    [p[0], p[3], p[2], p[1]].iter().for_each(|v| side.extend(v.to_be_bytes()));
                    side.extend(f32::to_be_bytes(volume));
                }
            }
            for (side, bytes) in [("BID", bid), ("ASK", ask)] {
                if !bytes.is_empty() {
                    let mut packed = Vec::new();
                    lzma_rs::lzma_compress(&mut &bytes[..], &mut packed).unwrap();
                    let month = date.format("%m").to_string().parse::<u32>().unwrap() - 1;
                    let path = format!("/EURUSD/2024/{month:02}/{}/{side}_candles_min_1.bi5", date.format("%d"));
                    files.insert(path, packed);
                }
            }
        }
        Source { files, ..Source::default() }
    }

    fn start(self) -> (String, Arc<Source>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let source = Arc::new(self);
        let shared = source.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let source = shared.clone();
                std::thread::spawn(move || source.answer(stream.unwrap()));
            }
        });
        (url, source)
    }

    fn answer(&self, mut stream: TcpStream) {
        let mut lines = BufReader::new(stream.try_clone().unwrap()).lines().map_while(Result::ok);
        let Some(first) = lines.next() else { return };
        lines.find(|line| line.is_empty());
        let path = first.split(' ').nth(1).unwrap().to_string();

        self.most_at_once.fetch_max(self.now.fetch_add(1, SeqCst) + 1, SeqCst);
        std::thread::sleep(self.delay);
        let (total, times) = {
            let mut asked = self.asked.lock().unwrap();
            asked.push(path.clone());
            (asked.len(), asked.iter().filter(|p| **p == path).count())
        };
        let empty = Vec::new();
        let body = self.files.get(&path).unwrap_or(&empty);
        let (status, length, sent) = if total <= self.refuse_first || self.refuse_after.is_some_and(|n| total > n) {
            (429, 0, &empty[..])
        } else if !self.files.contains_key(&path) {
            (404, 0, &empty[..])
        } else if self.flaky && times == 1 {
            (200, body.len(), &body[..body.len() / 2]) // connection drops halfway
        } else if self.flaky && times == 2 {
            (200, body.len() / 2, &body[..body.len() / 2]) // looks complete but isn't
        } else if self.flaky && times == 3 {
            (503, 0, &empty[..])
        } else {
            (200, body.len(), &body[..])
        };
        self.now.fetch_sub(1, SeqCst);
        let _ = write!(stream, "HTTP/1.1 {status} X\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n");
        let _ = stream.write_all(sent);
    }
}

/// A data folder whose EUR/USD file misses days 5 to 25 and the last week.
struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Folder {
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(folder.join("history")).unwrap();
        let mut minutes = all_minutes();
        minutes.retain(|m| !matches!((m.time - FIRST) / DAY, 5..=25 | 28..));
        tv_core::write(File::create(folder.join("history/EUR_USD_M1.csv.gz")).unwrap(), &minutes, 5).unwrap();
        Folder(folder)
    }

    fn file(&self) -> Vec<u8> {
        fs::read(self.0.join("history/EUR_USD_M1.csv.gz")).unwrap()
    }

    fn is_complete(&self) -> bool {
        tv_core::read(&self.file()[..], 5).unwrap() == all_minutes()
    }

    fn saved_days(&self) -> usize {
        let Ok(files) = fs::read_dir(self.0.join("history/partial/EUR_USD")) else { return 0 };
        files.filter(|f| f.as_ref().unwrap().file_name().to_str().unwrap().ends_with(".csv.gz")).count()
    }

    fn start(&self, url: &str) -> Child {
        self.start_with(url, &[])
    }

    fn start_with(&self, url: &str, more: &[&str]) -> Child {
        Command::new(env!("CARGO_BIN_EXE_chronex"))
            .args(more)
            .args(["download", "EUR_USD", "--until", LAST_DATE, "--retry-wait", "0.01", "--source", url, "--data"])
            .arg(&self.0)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap()
    }

    fn download(&self, url: &str) -> (bool, String) {
        self.download_with(url, &[])
    }

    fn download_with(&self, url: &str, more: &[&str]) -> (bool, String) {
        let Output { status, stdout, stderr } = self.start_with(url, more).wait_with_output().unwrap();
        let text = String::from_utf8([stdout, stderr].concat()).unwrap();
        assert_eq!(status.success(), text.contains("Done."), "{text}");
        assert_eq!(!status.success(), text.contains("FAILED"), "{text}");
        (status.success(), text)
    }
}

#[test]
fn survives_a_bad_connection() {
    let folder = Folder::new("bad_connection");
    let (url, source) = Source { flaky: true, delay: Duration::from_millis(2), ..Source::new() }.start();
    let (ok, text) = folder.download(&url);
    assert!(ok, "{text}");
    assert!(folder.is_complete());
    assert_eq!(folder.saved_days(), 0);
    assert!(source.most_at_once.load(SeqCst) <= 6);

    let asked = source.asked.lock().unwrap().len();
    assert!(folder.download(&url).1.contains("nothing missing"));
    assert_eq!(source.asked.lock().unwrap().len(), asked);
}

#[test]
fn continues_after_being_killed() {
    let folder = Folder::new("killed");
    let before = folder.file();
    let (url, source) = Source { delay: Duration::from_millis(60), ..Source::new() }.start();
    let mut program = folder.start(&url);
    let started = Instant::now();
    while folder.saved_days() < 8 {
        assert!(started.elapsed().as_secs() < 20, "no days were saved");
        std::thread::sleep(Duration::from_millis(5));
    }
    program.kill().unwrap();
    let output = program.wait_with_output().unwrap();
    assert!(!output.status.success());
    assert!(!String::from_utf8(output.stdout).unwrap().contains("Done"));
    assert!(folder.file() == before);

    let saved = folder.saved_days();
    assert!((8..20).contains(&saved), "{saved}");
    std::thread::sleep(Duration::from_millis(200));
    source.asked.lock().unwrap().clear();
    let (ok, text) = folder.download(&url);
    assert!(ok, "{text}");
    assert!(text.contains(&format!("{saved} already saved")), "{text}");
    assert!(folder.is_complete());

    let asked = source.asked.lock().unwrap();
    let days: HashSet<_> = asked.iter().map(|p| p.rsplit_once('/').unwrap().0).collect();
    let missing: usize = text.split("EUR/USD: ").nth(1).unwrap().split(' ').next().unwrap().parse().unwrap();
    assert_eq!(days.len(), missing - saved, "saved days must not be downloaded again");
}

#[test]
fn giving_up_is_a_failure() {
    let folder = Folder::new("refused");
    let before = folder.file();
    let (url, _) = Source { refuse_after: Some(20), ..Source::new() }.start();
    let (ok, text) = folder.download(&url);
    assert!(!ok);
    assert!(text.contains("429") && text.contains("not changed"), "{text}");
    assert!(folder.file() == before);
    assert!(folder.saved_days() > 0);

    let (url, _) = Source::new().start();
    assert!(folder.download(&url).0);
    assert!(folder.is_complete());
}

#[test]
fn a_source_without_prices_is_a_failure() {
    let folder = Folder::new("nothing_there");
    let before = folder.file();
    let (url, _) = Source { files: HashMap::new(), ..Source::new() }.start();
    let (ok, text) = folder.download(&url);
    assert!(!ok && text.contains("no holiday"), "{text}");
    assert!(folder.file() == before);
}

/// Holes of one day in the middle, and the last week missing.
fn with_old_holidays(folder: &Folder) -> Vec<Minute> {
    let mut minutes = all_minutes();
    minutes.retain(|m| !matches!((m.time - FIRST) / DAY, 8 | 16 | 28..));
    tv_core::write(File::create(folder.0.join("history/EUR_USD_M1.csv.gz")).unwrap(), &minutes, 5).unwrap();
    minutes
}

/// Without the files of 12 and 20 March, days 8 and 16.
fn without_holidays() -> Source {
    let mut source = Source::new();
    source.files.retain(|path, _| !path.contains("/02/12/") && !path.contains("/02/20/"));
    source
}

#[test]
fn an_old_day_without_prices_is_asked_for_once() {
    let folder = Folder::new("remembered");
    with_old_holidays(&folder);
    let (url, source) = without_holidays().start();
    let (ok, text) = folder.download(&url);
    assert!(ok, "{text}");
    let noted = fs::read_to_string(folder.0.join("history/EUR_USD.empty-days")).unwrap();
    assert_eq!(noted, "2024-03-12\n2024-03-20\n");

    source.asked.lock().unwrap().clear();
    let (ok, text) = folder.download(&url);
    assert!(ok && text.contains("nothing missing"), "{text}");
    assert!(source.asked.lock().unwrap().is_empty());
    // Asking from a day on asks again.
    assert!(folder.download_with(&url, &["--from", "2024-03-04"]).0);
    assert_eq!(source.asked.lock().unwrap().len(), 4);
}

#[test]
fn a_refused_old_holiday_doesnt_hold_back_the_newest_days() {
    let folder = Folder::new("old_refused");
    let mut before = with_old_holidays(&folder);
    // The newest days are 1 to 5 April: 10 requests. Everything after is refused.
    let (url, source) = Source { refuse_after: Some(10), ..without_holidays() }.start();
    let (ok, text) = folder.download(&url);
    assert!(!ok && text.contains("429") && text.contains("Only the newest days"), "{text}");
    let asked = source.asked.lock().unwrap();
    assert!(asked[..10].iter().all(|path| path.contains("/03/0")), "{asked:?}");
    let now = tv_core::read(&folder.file()[..], 5).unwrap();
    before.extend(all_minutes().into_iter().filter(|m| (m.time - FIRST) / DAY >= 28));
    assert!(now == before);
}

#[test]
fn goes_back_before_the_first_day_in_the_file() {
    let folder = Folder::new("further_back");
    let mut minutes = all_minutes();
    minutes.retain(|m| (m.time - FIRST) / DAY >= 14);
    tv_core::write(File::create(folder.0.join("history/EUR_USD_M1.csv.gz")).unwrap(), &minutes, 5).unwrap();
    let (url, _) = Source::new().start();
    let (ok, text) = folder.download_with(&url, &["--from", "2024-03-04"]);
    assert!(ok, "{text}");
    assert!(folder.is_complete());
}

#[test]
fn a_pause_means_one_at_a_time_and_waiting_out_refusals() {
    let folder = Folder::new("patient");
    let (url, source) = Source { refuse_first: 8, delay: Duration::from_millis(2), ..Source::new() }.start();
    let (ok, text) = folder.download_with(&url, &["--pause", "0.001"]);
    assert!(ok, "{text}");
    assert!(folder.is_complete());
    assert_eq!(source.most_at_once.load(SeqCst), 1);
    assert!(text.contains("Waiting"), "{text}");
}

#[test]
fn sharing_makes_a_file_for_every_year_and_later_only_the_new_one() {
    let folder = Folder::new("sharing");
    let path = folder.0.join("history/EUR_USD_M1.csv.gz");
    // Two minutes in 2023, three in 2024: the last one of a year and the first one of the next belong to different files.
    let minute = |time| Minute { time, bid: [108000; 4], ask: [108005; 4], volume: 1 };
    let new_year = 1_704_067_200;
    let mut minutes: Vec<_> =
        [new_year - 120, new_year - 60, new_year, new_year + 60, new_year + 120].map(minute).into();
    let share = |minutes: &[Minute]| {
        tv_core::write(File::create(&path).unwrap(), minutes, 5).unwrap();
        let program =
            Command::new(env!("CARGO_BIN_EXE_chronex")).args(["share", "--data"]).arg(&folder.0).output().unwrap();
        assert!(program.status.success(), "{program:?}");
    };
    let shared = |name: &str| fs::read(folder.0.join("share").join(name)).unwrap();
    share(&minutes);
    let old = shared("EUR_USD_2023.csv.gz");
    assert_eq!(tv_core::read(&old[..], 5).unwrap(), minutes[..2]);
    assert_eq!(tv_core::read(&shared("EUR_USD_2024.csv.gz")[..], 5).unwrap(), minutes[2..]);
    let time = || fs::metadata(folder.0.join("share/EUR_USD_2023.csv.gz")).unwrap().modified().unwrap();
    let before = time();

    minutes.push(minute(new_year + 180));
    share(&minutes);
    assert_eq!(time(), before, "the old year is left as it is");
    let new = shared("EUR_USD_2024.csv.gz");
    assert_eq!(tv_core::read(&new[..], 5).unwrap(), minutes[2..]);
    let list = String::from_utf8(shared("EUR_USD_years.txt")).unwrap();
    let line = |year, bytes: usize, m: &[Minute]| {
        format!("{year} {bytes} {} {} {}\n", m.len(), m[0].time, m[m.len() - 1].time)
    };
    assert_eq!(list, line(2023, old.len(), &minutes[..2]) + &line(2024, new.len(), &minutes[2..]));
    minutes[3].bid = [109000; 4];
    minutes[3].ask = [109005; 4];
    share(&minutes);
    assert_eq!(tv_core::read(&shared("EUR_USD_2024.csv.gz")[..], 5).unwrap(), minutes[2..]);
}
