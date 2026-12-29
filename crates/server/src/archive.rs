//! Immutable compressed files shared by sessions with the same market history.
use crate::api::Prices;
use ring::digest::{SHA256, digest};
use rusqlite::{Connection, OptionalExtension, params};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
};
use tv_core::Symbol;

pub fn key(bytes: &[u8]) -> String {
    digest(&SHA256, bytes).as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

pub struct Archive {
    root: PathBuf,
    current: Prices,
    versions: HashMap<&'static str, String>,
    loaded: Mutex<HashMap<String, Prices>>,
}

impl Archive {
    pub fn new(data: &Path, current: Prices, versions: HashMap<&'static str, String>) -> Self {
        Self { root: data.to_owned(), current, versions, loaded: Mutex::default() }
    }

    pub fn pin(&self, symbol: Symbol) -> Result<&str, String> {
        let version = &self.versions[symbol.id];
        let dir = self.root.join("replay-history");
        let path = dir.join(format!("{}-{version}.csv.gz", symbol.id));
        if !path.exists() {
            let save = || -> std::io::Result<()> {
                fs::create_dir_all(&dir)?;
                let temp = tempfile::NamedTempFile::new_in(&dir)?;
                fs::copy(self.root.join("history").join(symbol.file_name()), temp.path())?;
                if &key(&fs::read(temp.path())?) != version {
                    return Err(std::io::Error::other("Prices changed during the copy. Try again."));
                }
                temp.as_file().sync_all()?;
                temp.persist(&path)?;
                Ok(())
            };
            save().map_err(|e| format!("Cannot preserve {}: {e}", path.display()))?;
        }
        Ok(version)
    }

    pub fn initialize(&self, db: &Connection) -> Result<(), String> {
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS replay_versions(session INTEGER PRIMARY KEY, version TEXT NOT NULL) STRICT;",
        )
        .map_err(|e| e.to_string())?;
        for (symbol, _) in self.current.iter() {
            let missing = "SELECT id FROM sessions WHERE symbol=?1 AND id NOT IN (SELECT session FROM replay_versions)";
            if db.query_row(missing, [symbol.id], |_| Ok(())).optional().map_err(|e| e.to_string())?.is_some() {
                db.execute(
                    &format!("INSERT INTO replay_versions SELECT id, ?2 FROM ({missing})"),
                    params![symbol.id, self.pin(*symbol)?],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    pub fn prices(&self, db: &Connection, id: i64, symbol: &str) -> Result<Prices, String> {
        let version: Option<String> = db
            .query_row(
                "SELECT version FROM replay_versions JOIN sessions ON sessions.id=session
                 WHERE session=?1 AND symbol=?2",
                params![id, symbol],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(version) = version else { return Ok(self.current.clone()) };
        if self.versions.get(symbol) == Some(&version) {
            return Ok(self.current.clone());
        }
        let symbol = tv_core::SYMBOLS.into_iter().find(|s| s.id == symbol).ok_or("Unknown replay symbol")?;
        let name = format!("{}-{version}.csv.gz", symbol.id);
        let mut loaded = self.loaded.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(prices) = loaded.get(&name) {
            return Ok(prices.clone());
        }
        let path = self.root.join("replay-history").join(&name);
        let bytes = fs::read(&path).map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
        if key(&bytes) != version {
            return Err(format!("Damaged replay history: {}", path.display()));
        }
        let rows = tv_core::read(&bytes[..], symbol.decimals)?;
        let prices = Arc::new(vec![(symbol, rows)]);
        loaded.insert(name, prices.clone());
        Ok(prices)
    }
}
