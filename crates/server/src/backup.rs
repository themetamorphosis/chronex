//! A copy of `data/app.db` for every day the app runs, in `data/backups/`.

use std::{fs, path::Path};

use chrono::NaiveDate;
use rusqlite::{Connection, OpenFlags};

const KEPT: usize = 14;

/// Makes the copy of `today`, unless there is one, and removes all but the newest `KEPT`.
pub fn daily(data: &Path, today: NaiveDate) -> Result<(), String> {
    let folder = data.join("backups");
    let copy = folder.join(format!("app-{today}.db"));
    if copy.exists() {
        return Ok(());
    }
    let failed = |e: String| format!("{}: {e}", copy.display());
    fs::create_dir_all(&folder).map_err(|e| failed(e.to_string()))?;
    // Under another name first, so a copy that stopped halfway is never taken for a whole one.
    let new = copy.with_extension("db.new");
    let _ = fs::remove_file(&new);
    let into = new.to_str().ok_or_else(|| failed("the folder's name can't be written".into()))?;
    // SQLite's own copy, which is whole even while the app is writing.
    Connection::open_with_flags(data.join("app.db"), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .and_then(|db| db.execute("VACUUM INTO ?1", [into]))
        .map_err(|e| failed(e.to_string()))?;
    fs::rename(&new, &copy).map_err(|e| failed(e.to_string()))?;

    let mut days: Vec<NaiveDate> = fs::read_dir(&folder)
        .map_err(|e| failed(e.to_string()))?
        .filter_map(|file| file.ok()?.file_name().to_str()?.strip_prefix("app-")?.strip_suffix(".db")?.parse().ok())
        .collect();
    days.sort();
    for day in &days[..days.len().saturating_sub(KEPT)] {
        let old = folder.join(format!("app-{day}.db"));
        fs::remove_file(&old).map_err(|e| format!("{}: {e}", old.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_copy_a_day_and_the_newest_fourteen() {
        let data = std::env::temp_dir().join(format!("chronex-backup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        fs::create_dir_all(data.join("backups")).unwrap();
        let db = Connection::open(data.join("app.db")).unwrap();
        db.execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (1);").unwrap();
        fs::write(data.join("backups/mine.db"), "not one of ours").unwrap();

        let first: NaiveDate = "2026-03-01".parse().unwrap();
        let days: Vec<_> = first.iter_days().take(17).collect();
        for &day in &days {
            daily(&data, day).unwrap();
        }
        // Later the same day nothing is copied again, so a mistake made today doesn't reach today's copy.
        db.execute("INSERT INTO t VALUES (2)", []).unwrap();
        daily(&data, days[16]).unwrap();

        let mut names: Vec<_> = fs::read_dir(data.join("backups"))
            .unwrap()
            .map(|f| f.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        let mut expected: Vec<_> = days[3..].iter().map(|day| format!("app-{day}.db")).collect();
        expected.push("mine.db".into());
        assert_eq!(names, expected);
        let copy = Connection::open(data.join(format!("backups/app-{}.db", days[16]))).unwrap();
        let rows: i64 = copy.query_row("SELECT count(*) FROM t", [], |row| row.get(0)).unwrap();
        assert_eq!(rows, 1);
        // Windows can't delete files that are open.
        drop((db, copy));
        fs::remove_dir_all(&data).unwrap();
    }
}
