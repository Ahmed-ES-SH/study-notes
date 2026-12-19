//! Recovers notes from a database created in the wrong folder.
//!
//! Builds made after 2026-09-14 appended the app folder name twice and kept
//! the database in `study-notes/study-notes/`, while images and everything
//! else used `study-notes/`. Older builds used the right folder, so both
//! databases can exist and hold different notes.

use std::path::Path;

use rusqlite::{Connection, TransactionBehavior};

use super::migration::run_migrations;
use super::transfer::{table_columns, with_attached, BACKUPS_DIR_NAME, DATA_TABLES};

/// Merges the misplaced database into `conn`, then moves its folder to
/// `backups/` so this runs once. Nothing is deleted.
pub(crate) fn adopt_misplaced_database(
    conn: &mut Connection,
    data_dir: &Path,
) -> Result<(), String> {
    let misplaced_dir = data_dir.join(super::APP_DIR_NAME);
    let misplaced_db = misplaced_dir.join(super::DB_FILE_NAME);
    if !misplaced_db.is_file() {
        return Ok(());
    }

    let misplaced = Connection::open(&misplaced_db).map_err(|e| e.to_string())?;
    run_migrations(&misplaced).map_err(|e| e.to_string())?;
    misplaced.close().map_err(|(_, e)| e.to_string())?;
    with_attached(conn, &misplaced_db, merge_attached_rows)?;

    let backups = data_dir.join(BACKUPS_DIR_NAME);
    std::fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
    let kept = backups.join(format!(
        "misplaced-data-{}",
        chrono::Local::now().format("%Y-%m-%d_%H%M%S%3f")
    ));
    std::fs::rename(&misplaced_dir, &kept).map_err(|e| {
        format!(
            "could not move {} to {}: {e}",
            misplaced_dir.display(),
            kept.display()
        )
    })
}

/// Adds every row missing from `main`. When both databases hold the same row,
/// the most recently edited one wins.
fn merge_attached_rows(conn: &mut Connection) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    for table in DATA_TABLES {
        let columns = table_columns(&tx, table)?;
        let on_conflict = if columns.iter().any(|c| c == "updated_at") {
            let assignments: Vec<String> = columns
                .iter()
                .map(|c| format!("{c} = excluded.{c}"))
                .collect();
            format!(
                "UPDATE SET {} WHERE excluded.updated_at > {table}.updated_at",
                assignments.join(", ")
            )
        } else {
            "NOTHING".to_string()
        };
        let columns = columns.join(", ");
        // `WHERE true` keeps SQLite from parsing ON CONFLICT as a join.
        tx.execute(
            &format!(
                "INSERT INTO main.{table} ({columns})
                 SELECT {columns} FROM incoming.{table} WHERE true
                 ON CONFLICT (id) DO {on_conflict}"
            ),
            [],
        )?;
    }
    tx.commit()
}
