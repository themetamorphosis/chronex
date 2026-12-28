//! Updates the ready-made desktop program from its official GitHub release.
use std::{
    ffi::OsString,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use ring::digest::{SHA256, digest};
use serde_json::{Value, json};
use tempfile::{Builder, NamedTempFile};
use tokio::sync::{Mutex as AsyncMutex, Notify};

use crate::{api::Reply, fetch::Fetch};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const REPO: &str = "themetamorphosis/chronex";
const MAX_DOWNLOAD: u64 = 64 * 1024 * 1024;

#[derive(Clone)]
struct Release {
    version: String,
    url: String,
    size: u64,
    sha256: String,
}

struct Check {
    time: Instant,
    release: Option<Release>,
}

#[cfg(unix)]
struct Restart;
#[cfg(windows)]
type Restart = std::process::ChildStdin;

pub struct Updater {
    program: PathBuf,
    args: Vec<OsString>,
    asset: &'static str,
    checked: AsyncMutex<Option<Check>>,
    installing: AsyncMutex<()>,
    ready: Mutex<Option<Restart>>,
    shutdown: Notify,
}

impl Updater {
    pub fn new(port: Option<u16>) -> Option<Self> {
        let asset = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("linux", "x86_64") => "chronex-update-linux",
            ("macos", "aarch64") => "chronex-update-mac",
            ("windows", "x86_64") => "chronex-update-windows.exe",
            _ => return None,
        };
        let mut original = std::env::args_os().skip(1).peekable();
        original.next_if(|arg| arg == "--resume-after-update");
        let args = std::iter::once("--resume-after-update".into())
            .chain(original)
            .chain(port.into_iter().flat_map(|port| ["--port".into(), port.to_string().into()]))
            .collect();
        Some(Self {
            program: std::env::current_exe().ok()?,
            args,
            asset,
            checked: AsyncMutex::new(None),
            installing: AsyncMutex::new(()),
            ready: Mutex::new(None),
            shutdown: Notify::new(),
        })
    }

    async fn latest(&self) -> Option<Release> {
        let mut checked = self.checked.lock().await;
        if let Some(last) = &*checked
            && last.time.elapsed() < Duration::from_secs(300)
        {
            return last.release.clone();
        }
        let asset = self.asset;
        let release = tokio::task::spawn_blocking(move || latest(asset)).await.ok().flatten();
        *checked = Some(Check { time: Instant::now(), release: release.clone() });
        release
    }

    pub async fn wait(&self) {
        self.shutdown.notified().await;
    }

    pub fn restart(&self) -> Result<(), String> {
        let ready = self.ready.lock().unwrap().take().ok_or("The update wasn't prepared.")?;
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            let Restart = ready;
            Err(format!("Couldn't restart chronex: {}", Command::new(&self.program).args(&self.args).exec()))
        }
        #[cfg(windows)]
        {
            let mut helper = ready;
            helper.write_all(b"1").map_err(|e| format!("Couldn't start the update: {e}"))
        }
    }
}

type UpdateState = (Arc<Fetch>, Option<Arc<Updater>>);

pub fn router(fetch: Arc<Fetch>, updater: Option<Arc<Updater>>) -> Router {
    Router::new()
        .route("/api/version", get(async || Json(json!({ "version": VERSION }))))
        .route("/api/update", get(check).post(install))
        .with_state((fetch, updater))
}

async fn check(State((_, updater)): State<UpdateState>) -> Json<Value> {
    let release = match updater {
        Some(updater) => updater.latest().await,
        None => None,
    };
    Json(json!({ "version": release.map(|r| r.version) }))
}

fn refusal(status: StatusCode, error: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": error.into() })))
}

async fn install(State((fetch, updater)): State<UpdateState>, Json(body): Json<Value>) -> Reply {
    // Requiring JSON keeps another website from submitting this with a cross-origin form.
    let Some(updater) = updater else {
        return Err(refusal(StatusCode::CONFLICT, "Update this copy the same way you installed it."));
    };
    let _installing = updater
        .installing
        .try_lock()
        .map_err(|_| refusal(StatusCode::CONFLICT, "An update is already downloading."))?;
    let release =
        updater.latest().await.filter(|r| body["version"].as_str() == Some(r.version.as_str())).ok_or_else(|| {
            refusal(StatusCode::CONFLICT, "This update is unavailable. Check again in a few minutes.")
        })?;

    let work = updater.clone();
    tokio::task::spawn_blocking(move || {
        let staged = stage(&work.program, &release).map_err(|e| refusal(StatusCode::BAD_GATEWAY, e))?;
        fetch
            .prepare_update(|| {
                let ready = replace_or_delegate(staged, &work.program, &work.args).map_err(|e| e.to_string())?;
                *work.ready.lock().unwrap() = Some(ready);
                Ok(())
            })
            .map_err(|e| refusal(StatusCode::CONFLICT, e))?;
        work.shutdown.notify_one();
        Ok::<(), (StatusCode, Json<Value>)>(())
    })
    .await
    .map_err(|_| refusal(StatusCode::INTERNAL_SERVER_ERROR, "The update couldn't be prepared."))??;
    Ok(Json(json!({ "restarting": true })))
}

fn agent(timeout: u64) -> ureq::Agent {
    ureq::Agent::config_builder().https_only(true).timeout_global(Some(Duration::from_secs(timeout))).build().into()
}

fn latest(asset: &str) -> Option<Release> {
    let mut reply = agent(10)
        .get(format!("https://api.github.com/repos/{REPO}/releases/latest"))
        .header("accept", "application/vnd.github+json")
        .header("user-agent", format!("chronex/{VERSION}"))
        .call()
        .ok()?;
    let bytes = reply.body_mut().with_config().limit(1024 * 1024).read_to_vec().ok()?;
    select_release(&serde_json::from_slice(&bytes).ok()?, VERSION, asset)
}

fn version(text: &str) -> Option<[u32; 3]> {
    let parts: [&str; 3] = text.split('.').collect::<Vec<_>>().try_into().ok()?;
    let numbers = parts.map(|part| part.parse::<u32>().ok());
    let [major, minor, patch] = numbers;
    let values = [major?, minor?, patch?];
    // Accept canonical stable tags, which are also safe in the download URL.
    (format!("{}.{}.{}", values[0], values[1], values[2]) == text).then_some(values)
}

fn select_release(body: &Value, current: &str, asset: &str) -> Option<Release> {
    if body["draft"].as_bool()? || body["prerelease"].as_bool()? {
        return None;
    }
    let tag = body["tag_name"].as_str()?;
    let available = tag.strip_prefix('v')?;
    if version(available)? <= version(current)? {
        return None;
    }
    let url = format!("https://github.com/{REPO}/releases/download/{tag}/{asset}");
    let file = body["assets"].as_array()?.iter().find(|file| {
        file["name"].as_str() == Some(asset)
            && file["state"].as_str() == Some("uploaded")
            && file["browser_download_url"].as_str() == Some(url.as_str())
    })?;
    let size = file["size"].as_u64()?;
    let sha256 = file["digest"].as_str()?.strip_prefix("sha256:")?;
    if !(1..=MAX_DOWNLOAD).contains(&size) || sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(Release { version: available.into(), url, size, sha256: sha256.to_ascii_lowercase() })
}

fn stage(program: &Path, release: &Release) -> Result<NamedTempFile, String> {
    let bytes = agent(90)
        .get(&release.url)
        .call()
        .and_then(|mut reply| reply.body_mut().with_config().limit(release.size).read_to_vec())
        .map_err(|e| format!("Couldn't download chronex: {e}"))?;
    if !verified(&bytes, release) {
        return Err("The download didn't match the published checksum. Try again later.".into());
    }

    let write = || -> std::io::Result<NamedTempFile> {
        let folder = program.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
        let mut staged = temporary_program(folder)?;
        staged.write_all(&bytes)?;
        #[cfg(unix)]
        staged.as_file().set_permissions(std::fs::metadata(program)?.permissions())?;
        staged.as_file().sync_all()?;
        Ok(staged)
    };
    write().map_err(|e| format!("Couldn't prepare the update beside {}: {e}", program.display()))
}

fn verified(bytes: &[u8], release: &Release) -> bool {
    bytes.len() as u64 == release.size
        && digest(&SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>() == release.sha256
}

fn temporary_program(folder: &Path) -> std::io::Result<NamedTempFile> {
    Builder::new().prefix(".chronex-update-").suffix(std::env::consts::EXE_SUFFIX).tempfile_in(folder)
}

#[cfg(unix)]
fn replace_or_delegate(staged: NamedTempFile, program: &Path, _: &[OsString]) -> std::io::Result<Restart> {
    staged.persist(program)?;
    Ok(Restart)
}

#[cfg(windows)]
fn replace_or_delegate(staged: NamedTempFile, program: &Path, args: &[OsString]) -> std::io::Result<Restart> {
    use std::process::Stdio;

    let (_, path) = staged.keep()?;
    let child = Command::new(&path).arg("--finish-update").arg(program).args(args).stdin(Stdio::piped()).spawn();
    match child {
        Ok(mut child) => Ok(child.stdin.take().expect("a pipe was opened")),
        Err(e) => {
            let _ = std::fs::remove_file(path);
            Err(e)
        }
    }
}

/// Windows locks the running executable. After the old server closes, the verified download replaces it.
#[cfg(windows)]
pub fn finish(mut args: impl Iterator<Item = OsString>) -> std::process::ExitCode {
    use std::{io::Read, process::ExitCode};

    fn replace(from: &Path, program: &Path) -> std::io::Result<()> {
        let mut staged = temporary_program(program.parent().ok_or(std::io::ErrorKind::InvalidInput)?)?;
        std::io::copy(&mut std::fs::File::open(from)?, &mut staged)?;
        staged.as_file().sync_all()?;
        let mut last = None;
        for _ in 0..100 {
            match staged.persist(program) {
                Ok(_) => return Ok(()),
                Err(e) => {
                    last = Some(e.error);
                    staged = e.file;
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        }
        Err(last.expect("at least one replacement attempt"))
    }

    let Some(program) = args.next().map(PathBuf::from) else { return ExitCode::FAILURE };
    let Ok(this) = std::env::current_exe() else { return ExitCode::FAILURE };
    if this == program
        || this.parent() != program.parent()
        || !this.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with(".chronex-update-"))
    {
        return ExitCode::FAILURE;
    }
    let mut ready = [0];
    let proceed = std::io::stdin().read_exact(&mut ready).is_ok() && ready == [b'1'];
    let mut code = ExitCode::SUCCESS;
    if proceed {
        if let Err(e) = replace(&this, &program) {
            eprintln!("Couldn't install the chronex update: {e}");
            code = ExitCode::FAILURE;
        }
        if let Err(e) = Command::new(program).args(args).spawn() {
            eprintln!("Couldn't restart chronex: {e}");
            code = ExitCode::FAILURE;
        }
    }
    let _ = crate::start::remove_program(&this);
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_only_to_a_newer_stable_release_with_the_official_platform_asset() {
        let name = "chronex-update-linux";
        let url = format!("https://github.com/{REPO}/releases/download/v0.1.10/{name}");
        let mut body = json!({
            "tag_name": "v0.1.10", "draft": false, "prerelease": false,
            "assets": [{
                "name": name, "state": "uploaded", "browser_download_url": url, "size": 42, "digest": format!("sha256:{}", "a".repeat(64))
            }],
        });
        let got = select_release(&body, "0.1.9", name).unwrap();
        assert_eq!(got.version, "0.1.10");
        assert_eq!(got.url, url);
        assert!(select_release(&body, "0.1.10", name).is_none());
        assert!(select_release(&body, "0.2.0", name).is_none());
        assert!(select_release(&body, "0.1.9", "chronex-update-mac").is_none());
        let mut prerelease = body.clone();
        prerelease["prerelease"] = json!(true);
        assert!(select_release(&prerelease, "0.1.9", name).is_none());
        body["assets"][0]["browser_download_url"] = json!("https://example.com/update");
        assert!(select_release(&body, "0.1.9", name).is_none());
    }

    #[test]
    fn download_must_match_both_digest_and_size() {
        let mut release = Release {
            version: "0.1.10".into(),
            url: String::new(),
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
        };
        assert!(verified(b"abc", &release));
        assert!(!verified(b"abd", &release));
        release.size = 4;
        assert!(!verified(b"abc", &release));
    }
}
