//! `/api/history`: downloads prices while the app runs, and then puts the app with the new ones in place of the old one.

use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{Request, State, rejection::JsonRejection},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use chrono::{Days, NaiveDate};
use serde_json::{Value, json};
use tower::ServiceExt;
use tv_core::{SYMBOLS, Symbol};

use crate::api::Reply;
use crate::download::{self, Progress, Settings, Stage};

/// The day of the last daily download that worked, in UTC. `chronex.sh` uses the same file.
const DOWNLOADED: &str = ".downloaded";

/// A request that is under way can take a minute.
const PATIENCE: Duration = Duration::from_secs(90);

type Build = Box<dyn Fn() -> Result<Router, String> + Send + Sync>;

pub struct Fetch {
    history: PathBuf,
    source: String,
    retry_wait: Duration,
    /// Makes the app from the files as they are.
    build: Build,
    app: RwLock<Router>,
    now: Mutex<Now>,
}

#[derive(Default)]
struct Now {
    running: Option<Arc<Progress>>,
    /// How the last one ended: "done", "stopped" or "failed", and why.
    result: Option<&'static str>,
    problem: Option<String>,
    /// How many times the prices have changed, so the page knows when to ask for them again.
    updates: u32,
    /// The app is being deleted.
    closed: bool,
}

/// The whole app: what `build` makes, and the calls for fetching.
pub fn router(
    history: PathBuf,
    source: String,
    retry_wait: Duration,
    build: impl Fn() -> Result<Router, String> + Send + Sync + 'static,
) -> Result<(Router, Arc<Fetch>), String> {
    let app = RwLock::new(build()?);
    let fetch = Arc::new(Fetch { history, source, retry_wait, build: Box::new(build), app, now: Mutex::default() });
    let router = Router::new()
        .route("/api/history", get(tell).post(start).delete(stop))
        .fallback(async |State(fetch): State<Arc<Fetch>>, request: Request| {
            let app = fetch.app.read().unwrap_or_else(PoisonError::into_inner).clone();
            app.oneshot(request).await.into_response()
        })
        .with_state(fetch.clone());
    Ok((router, fetch))
}

async fn tell(State(fetch): State<Arc<Fetch>>) -> Json<Value> {
    Json(fetch.tell())
}

async fn start(State(fetch): State<Arc<Fetch>>, body: Result<Json<Value>, JsonRejection>) -> Reply {
    let wrong = |status, text: String| (status, Json(json!({ "error": text })));
    let bad = |text| wrong(StatusCode::BAD_REQUEST, text);
    let Json(body) = body.map_err(|e| bad(e.body_text()))?;
    let from = body.get("from").and_then(Value::as_str).ok_or_else(|| bad("\"from\" is missing.".into()))?;
    let until = download::parse_until(None).map_err(bad)?;
    let from = download::parse_from(Some(from.into()), until)
        .map_err(|_| bad(format!("\"from\" must look like 2003-05-05 and not be later than {until}.")))?;
    let symbols = match body.get("symbols") {
        None => SYMBOLS.to_vec(),
        Some(list) => {
            let list = list.as_array().filter(|list| !list.is_empty());
            let list = list.ok_or_else(|| bad("\"symbols\" must be a list with at least one symbol.".into()))?;
            // In the order of the app, and none twice.
            let known = SYMBOLS.into_iter().filter(|s| list.iter().any(|id| id == s.id)).collect::<Vec<_>>();
            match list.iter().find(|id| !known.iter().any(|s| *id == s.id)) {
                Some(id) => return Err(bad(format!("Unknown symbol {id}."))),
                None => known,
            }
        }
    };
    if !fetch.begin(symbols, from, until, |_| ()) {
        return Err(wrong(StatusCode::CONFLICT, "Prices are already being fetched.".into()));
    }
    Ok(Json(fetch.tell()))
}

/// It ends a moment later, when the requests that are under way have ended.
async fn stop(State(fetch): State<Arc<Fetch>>) -> Json<Value> {
    if let Some(progress) = &fetch.now().running {
        progress.stop();
    }
    Json(fetch.tell())
}

impl Fetch {
    fn now(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts it, unless one is running. `after` is told whether it all worked.
    fn begin(
        self: &Arc<Self>,
        symbols: Vec<Symbol>,
        from: Option<NaiveDate>,
        until: NaiveDate,
        after: impl FnOnce(bool) + Send + 'static,
    ) -> bool {
        let source = self.source.clone();
        let settings = Settings { source, from, pause: None, wait_out: true, until, retry_wait: self.retry_wait };
        let mut now = self.now();
        if now.running.is_some() || now.closed {
            return false;
        }
        let progress = Arc::new(Progress::default());
        *now = Now { running: Some(progress.clone()), updates: now.updates, ..Now::default() };
        let fetch = self.clone();
        std::thread::spawn(move || after(fetch.run(&symbols, &settings, &progress)));
        true
    }

    /// Stops fetching and lets go of all files, for good.
    pub fn close(&self) -> Result<(), String> {
        let started = Instant::now();
        loop {
            let mut now = self.now();
            match &now.running {
                Some(progress) => progress.stop(),
                None => {
                    now.closed = true;
                    break;
                }
            }
            drop(now);
            if started.elapsed() > PATIENCE {
                return Err("Fetching prices didn't stop. Nothing was deleted. Try again in a minute.".into());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        *self.app.write().unwrap_or_else(PoisonError::into_inner) = Router::new();
        Ok(())
    }

    /// Gets the newest prices of the symbols that are there, once a day.
    pub fn daily(self: &Arc<Self>) -> Result<(), String> {
        let symbols: Vec<_> = SYMBOLS.into_iter().filter(|s| self.history.join(s.file_name()).exists()).collect();
        let file = self.history.with_file_name(DOWNLOADED);
        let until = download::parse_until(None)?;
        let today = (until + Days::new(1)).to_string();
        if symbols.is_empty() || std::fs::read_to_string(&file).is_ok_and(|day| day.trim() == today) {
            return Ok(());
        }
        self.begin(symbols, None, until, move |worked| {
            if worked && let Err(e) = std::fs::write(&file, today) {
                eprintln!("{}: {e}", file.display());
            }
        });
        Ok(())
    }

    fn tell(&self) -> Value {
        let now = self.now();
        let report = now.running.as_ref().map(|progress| progress.report());
        let stage = report.as_ref().map(|report| match report.stage {
            Stage::Looking => "looking",
            Stage::Fetching => "fetching",
            Stage::Saving => "saving",
        });
        json!({
            "running": report.is_some(),
            "stage": stage,
            "share": report.as_ref().map(|r| r.share),
            "left": report.as_ref().and_then(|r| r.left).map(|left| left.as_secs_f64().ceil()),
            "waiting": report.as_ref().is_some_and(|r| r.waiting),
            "stopping": now.running.as_ref().is_some_and(|progress| progress.stopped()),
            "result": now.result,
            "problem": now.problem,
            "updates": now.updates,
        })
    }

    fn run(&self, symbols: &[Symbol], settings: &Settings, progress: &Progress) -> bool {
        let work = || {
            let fetched = download::run(&self.history, symbols, settings, progress);
            // Even after a problem one of the symbols can be complete.
            if progress.changed() {
                let app = (self.build)()?;
                *self.app.write().unwrap_or_else(PoisonError::into_inner) = app;
                self.now().updates += 1;
            }
            fetched
        };
        let ended = catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| Err("fetching crashed".into()));
        let worked = ended.is_ok();
        let mut now = self.now();
        now.running = None;
        (now.result, now.problem) = match ended {
            Ok(()) => (Some("done"), None),
            Err(_) if progress.stopped() => (Some("stopped"), None),
            Err(e) => {
                eprintln!("FETCHING PRICES FAILED: {e}");
                // The rest is about the command.
                (Some("failed"), e.lines().next().map(str::to_string))
            }
        };
        worked
    }
}
