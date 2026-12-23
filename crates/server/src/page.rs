//! The files that the browser gets: from a folder, or from inside the program in the ready-made downloads.

use std::path::PathBuf;

use axum::{
    Router,
    http::{StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use tower_http::services::ServeDir;

/// Name and content.
#[cfg(feature = "bundled")]
static INSIDE: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/page.rs"));
#[cfg(not(feature = "bundled"))]
static INSIDE: &[(&str, &[u8])] = &[];

pub enum Page {
    Folder(PathBuf),
    Inside,
}

impl Page {
    /// The folder that was asked for, else what is inside, else where the build puts it.
    pub fn find(folder: Option<String>) -> Page {
        match folder {
            Some(folder) => Page::Folder(folder.into()),
            None if INSIDE.is_empty() => Page::Folder("web/dist".into()),
            None => Page::Inside,
        }
    }

    pub fn is_inside(&self) -> bool {
        matches!(self, Page::Inside)
    }

    pub fn check(&self) -> Result<(), String> {
        match self {
            Page::Folder(folder) if !folder.join("index.html").is_file() => Err(format!(
                "The page isn't built yet: {} has no index.html. Run: npm --prefix web run build",
                folder.display()
            )),
            _ => Ok(()),
        }
    }

    /// For every address that `app` doesn't know.
    pub fn serve(&self, app: Router) -> Router {
        match self {
            Page::Folder(folder) => app.fallback_service(ServeDir::new(folder)),
            Page::Inside => app.fallback(async |address: Uri| inside(address.path())),
        }
    }
}

fn inside(path: &str) -> Response {
    let name = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
    let Some((_, content)) = INSIDE.iter().find(|(known, _)| *known == name) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let kind = match name.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    };
    // Asked for again every time, so that a newer version never shows an old page.
    ([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "no-cache")], *content).into_response()
}
