//! `/api/uninstall`: deletes the ready-made program with everything it keeps, and ends it.

use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use serde_json::{Value, json};

use crate::{api::Reply, fetch::Fetch, start};

struct Uninstall {
    fetch: Arc<Fetch>,
    /// Only what the program made for itself. Never a folder that someone named, or the one of the code.
    folder: Option<PathBuf>,
}

pub fn router(fetch: Arc<Fetch>, folder: Option<PathBuf>) -> Router {
    Router::new().route("/api/uninstall", get(tell).post(uninstall)).with_state(Arc::new(Uninstall { fetch, folder }))
}

async fn tell(State(this): State<Arc<Uninstall>>) -> Json<Value> {
    Json(json!({ "folder": this.folder.as_ref().map(|folder| folder.display().to_string()) }))
}

/// `left` is what couldn't be deleted, and why. The program ends in any case.
async fn uninstall(State(this): State<Arc<Uninstall>>, body: Result<Json<Value>, JsonRejection>) -> Reply {
    let wrong = |status, text: String| (status, Json(json!({ "error": text })));
    // Another website can't send JSON here, and `only_here` in api.rs refuses one that pretends to be this one.
    let Json(body) = body.map_err(|e| wrong(StatusCode::BAD_REQUEST, e.body_text()))?;
    if body != json!({ "everything": true }) {
        return Err(wrong(StatusCode::BAD_REQUEST, "\"everything\" must be true.".into()));
    }
    let Some(folder) = this.folder.clone() else {
        return Err(wrong(StatusCode::CONFLICT, "Only the ready-made program with its own folder can do this.".into()));
    };
    let work = move || {
        this.fetch.close()?;
        Ok(remove_all(&folder))
    };
    let left = tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| wrong(StatusCode::INTERNAL_SERVER_ERROR, "Uninstalling crashed.".into()))?
        .map_err(|e| wrong(StatusCode::CONFLICT, e))?;
    match &left[..] {
        [] => println!("chronex is uninstalled."),
        left => eprintln!("COULDN'T DELETE EVERYTHING:\n{}", left.join("\n")),
    }
    // The page gets its answer first.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(1));
        std::process::exit(0);
    });
    Ok(Json(json!({ "left": left })))
}

fn remove_all(folder: &Path) -> Vec<String> {
    let mut left = Vec::new();
    let mut remove = |path: &Path, how: fn(&Path) -> std::io::Result<()>| {
        if let Err(e) = patiently(|| how(path)) {
            left.push(format!("{}: {e}", path.display()));
        }
    };
    // Before the folder, because they tell whether they belong to it.
    #[cfg(target_os = "linux")]
    for icon in start::icons(folder) {
        // The same names are used by an icon that starts the app from the code.
        let ours = format!("Exec=\"{}\"", start::program(folder).display());
        if std::fs::read_to_string(&icon).is_ok_and(|entry| entry.lines().any(|line| line == ours)) {
            remove(&icon, |path| std::fs::remove_file(path));
        }
    }
    #[cfg(target_os = "macos")]
    {
        let [app, on_desktop] = start::icons();
        let ours = start::launcher(&start::program(folder));
        if std::fs::read_to_string(app.join(start::LAUNCHER)).is_ok_and(|launcher| launcher == ours) {
            if std::fs::read_link(&on_desktop).is_ok_and(|to| to == app) {
                remove(&on_desktop, |path| std::fs::remove_file(path));
            }
            remove(&app, |path| std::fs::remove_dir_all(path));
        }
    }
    remove(folder, |path| std::fs::remove_dir_all(path));
    match std::env::current_exe() {
        Ok(program) => remove(&program, start::remove_program),
        Err(e) => left.push(format!("The program itself: {e}")),
    }
    left
}

/// Windows doesn't delete a file while something still reads it, and the last answers can be on their way.
fn patiently(mut remove: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    for _ in 0..30 {
        match remove() {
            Err(e) if e.kind() != ErrorKind::NotFound => std::thread::sleep(Duration::from_millis(100)),
            _ => return Ok(()),
        }
    }
    match remove() {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        ended => ended,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_gone_already_is_no_problem() {
        assert!(patiently(|| Err(ErrorKind::NotFound.into())).is_ok());
        let mut tries = 0;
        let busy_twice = || {
            tries += 1;
            if tries < 3 { Err(ErrorKind::PermissionDenied.into()) } else { Ok(()) }
        };
        assert!(patiently(busy_twice).is_ok());
        assert_eq!(tries, 3);
    }
}
