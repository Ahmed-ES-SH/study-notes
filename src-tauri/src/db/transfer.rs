//! Moves the whole library between devices as one `.studynotes` file.
//!
//! The file is a SQLite copy of the database with the image files stored in an
//! extra `export_assets` table. Importing copies its rows over the open
//! database in a single transaction, so a failed import leaves the old data
//! untouched and no connection or file swap is needed.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, ErrorCode, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

use super::commands::{remove_asset_files, resolve_asset_disk_path_under};
use super::migration::{run_migrations, CURRENT_VERSION};

pub(crate) const EXPORT_EXTENSION: &str = "studynotes";
/// SQLite `application_id` that marks a file as a Study Notes export ("STNT").
pub(crate) const EXPORT_APPLICATION_ID: i64 = 0x5354_4E54;
const STAGED_IMPORT_NAME: &str = "import-staging.studynotes";
pub(crate) const BACKUPS_DIR_NAME: &str = "backups";

/// Every user-data table, parents before children. A migration that adds a
/// table must add it here too, or imports will silently leave it out.
pub(crate) const DATA_TABLES: [&str; 4] = ["main_sections", "subsections", "notes", "assets"];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LibraryCounts {
    pub sections: i64,
    pub subsections: i64,
    pub notes: i64,
    pub images: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExportSummary {
    pub path: String,
    pub counts: LibraryCounts,
    /// Images listed in the database whose file is no longer on disk.
    pub missing_images: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportPreview {
    pub file_name: String,
    pub incoming: LibraryCounts,
    pub current: LibraryCounts,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportSummary {
    pub counts: LibraryCounts,
    /// Export of the replaced data; importing it undoes the import.
    pub backup_path: String,
}

// ── Commands ────────────────────────────────────────────────────────
//
// `command(async)` keeps these off the main thread: the blocking file dialogs
// require it, and large libraries must not freeze the window.

/// Asks where to save, then exports. Returns `None` if the user cancels.
#[tauri::command(async)]
pub fn export_data(
    window: WebviewWindow,
    state: State<'_, Mutex<Connection>>,
) -> Result<Option<ExportSummary>, String> {
    let default_name = format!(
        "study-notes-{}.{EXPORT_EXTENSION}",
        chrono::Local::now().format("%Y-%m-%d")
    );
    let Some(picked) = file_dialog(&window)
        .set_file_name(default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let dest = with_export_extension(picked.into_path().map_err(|e| e.to_string())?)?;

    let conn = state.lock().map_err(|e| e.to_string())?;
    let data_dir = super::data_dir().map_err(|e| e.to_string())?;
    export_library(&conn, &data_dir, &dest).map(Some)
}

/// Asks for a file and validates a private copy of it without changing any
/// data. Returns `None` if the user cancels.
#[tauri::command(async)]
pub fn prepare_import(
    window: WebviewWindow,
    state: State<'_, Mutex<Connection>>,
) -> Result<Option<ImportPreview>, String> {
    let Some(picked) = file_dialog(&window).blocking_pick_file() else {
        return Ok(None);
    };
    let source = picked.into_path().map_err(|e| e.to_string())?;
    let data_dir = super::data_dir().map_err(|e| e.to_string())?;
    let incoming = stage_import(&source, &data_dir)?;

    let conn = state.lock().map_err(|e| e.to_string())?;
    Ok(Some(ImportPreview {
        file_name: source
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        incoming,
        current: count_library(&conn).map_err(|e| e.to_string())?,
    }))
}

/// Replaces all data with the file validated by `prepare_import`.
#[tauri::command(async)]
pub fn apply_import(state: State<'_, Mutex<Connection>>) -> Result<ImportSummary, String> {
    let mut conn = state.lock().map_err(|e| e.to_string())?;
    let data_dir = super::data_dir().map_err(|e| e.to_string())?;
    apply_staged_import(&mut conn, &data_dir)
}

fn file_dialog(window: &WebviewWindow) -> FileDialogBuilder<tauri::Wry> {
    window
        .dialog()
        .file()
        .set_parent(window)
        .add_filter("Study Notes export", &[EXPORT_EXTENSION])
}

/// Adds the export extension when the user typed a name without it. The save
/// dialog only confirmed overwriting the name as typed, so the completed name
/// must not exist yet.
pub(crate) fn with_export_extension(path: PathBuf) -> Result<PathBuf, String> {
    if path.extension().is_some_and(|ext| ext == EXPORT_EXTENSION) {
        return Ok(path);
    }
    let mut name = path.into_os_string();
    name.push(format!(".{EXPORT_EXTENSION}"));
    let completed = PathBuf::from(name);
    if completed.exists() {
        return Err(format!(
            "{} already exists. Choose another name.",
            completed.display()
        ));
    }
    Ok(completed)
}

// ── Export ──────────────────────────────────────────────────────────

/// Writes the library to `dest`. The file is built next to `dest` and renamed
/// into place, so a failure never damages an existing export.
pub(crate) fn export_library(
    conn: &Connection,
    data_dir: &Path,
    dest: &Path,
) -> Result<ExportSummary, String> {
    let partial = dest.with_file_name(format!(".study-notes-{}.partial", uuid::Uuid::new_v4()));
    let result = write_export(conn, data_dir, &partial)
        .and_then(|summary| {
            std::fs::rename(&partial, dest).map_err(|e| e.to_string())?;
            Ok(ExportSummary {
                path: dest.display().to_string(),
                ..summary
            })
        })
        .map_err(|e| format!("Could not export to {}: {e}", dest.display()));
    if result.is_err() {
        std::fs::remove_file(&partial).ok();
    }
    result
}

fn write_export(conn: &Connection, data_dir: &Path, dest: &Path) -> Result<ExportSummary, String> {
    conn.execute("VACUUM INTO ?1", [path_str(dest)?])
        .map_err(|e| e.to_string())?;

    let mut export = Connection::open(dest).map_err(|e| e.to_string())?;
    let tx = export.transaction().map_err(|e| e.to_string())?;
    // VACUUM may renumber rowids, which the external-content search index
    // points at, so the copy needs its index rebuilt.
    tx.execute_batch(&format!(
        "PRAGMA application_id = {EXPORT_APPLICATION_ID};
         INSERT INTO notes_fts(notes_fts) VALUES('rebuild');
         CREATE TABLE export_assets (file_path TEXT PRIMARY KEY, bytes BLOB NOT NULL);"
    ))
    .map_err(|e| e.to_string())?;

    let mut missing_images = 0;
    for file_path in asset_paths(&tx).map_err(|e| e.to_string())? {
        let bytes = match resolve_asset_disk_path_under(data_dir, &file_path).map(std::fs::read) {
            Some(Ok(bytes)) => bytes,
            Some(Err(e)) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("could not read image {file_path}: {e}"));
            }
            _ => {
                missing_images += 1;
                continue;
            }
        };
        tx.execute(
            "INSERT INTO export_assets (file_path, bytes) VALUES (?1, ?2)",
            rusqlite::params![file_path, bytes],
        )
        .map_err(|e| e.to_string())?;
    }
    let counts = count_library(&tx).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    export.close().map_err(|(_, e)| e.to_string())?;

    Ok(ExportSummary {
        path: dest.display().to_string(),
        counts,
        missing_images,
    })
}

// ── Import ──────────────────────────────────────────────────────────

/// Copies `source` into the data directory, then validates and upgrades the
/// copy. The user's file is only ever read.
pub(crate) fn stage_import(source: &Path, data_dir: &Path) -> Result<LibraryCounts, String> {
    discard_staged_import(data_dir);
    let staged = staged_import_path(data_dir);
    let result = std::fs::copy(source, &staged)
        .map_err(|e| format!("Could not read {}: {e}", source.display()))
        .and_then(|_| validate_staged(&staged));
    if result.is_err() {
        discard_staged_import(data_dir);
    }
    result
}

pub(crate) fn discard_staged_import(data_dir: &Path) {
    let staged = staged_import_path(data_dir);
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let mut file = staged.clone().into_os_string();
        file.push(suffix);
        std::fs::remove_file(file).ok();
    }
}

pub(crate) fn staged_import_path(data_dir: &Path) -> PathBuf {
    data_dir.join(STAGED_IMPORT_NAME)
}

fn validate_staged(staged: &Path) -> Result<LibraryCounts, String> {
    const NOT_AN_EXPORT: &str = "This is not a Study Notes export file.";
    const DAMAGED: &str = "This file is damaged and cannot be imported.";

    let conn = Connection::open(staged).map_err(|e| e.to_string())?;
    let application_id: i64 = conn
        .query_row("PRAGMA application_id", [], |r| r.get(0))
        .map_err(|e| match e.sqlite_error_code() {
            Some(ErrorCode::NotADatabase) => NOT_AN_EXPORT,
            _ => DAMAGED,
        })?;
    if application_id != EXPORT_APPLICATION_ID {
        return Err(NOT_AN_EXPORT.into());
    }
    // The file comes from outside the app: don't let its schema call
    // anything with side effects.
    conn.execute_batch("PRAGMA trusted_schema = OFF;")
        .map_err(|e| e.to_string())?;

    let check: String = conn
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(|_| DAMAGED)?;
    if check != "ok" {
        return Err(DAMAGED.into());
    }

    let version: i64 = conn
        .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get(0))
        .map_err(|_| DAMAGED)?;
    if version > CURRENT_VERSION {
        return Err(
            "This file was made by a newer version of Study Notes. Update the app on this \
             device, then import it again."
                .into(),
        );
    }
    run_migrations(&conn).map_err(|e| format!("{DAMAGED} ({e})"))?;

    let broken_reference = conn
        .query_row("PRAGMA foreign_key_check", [], |_| Ok(()))
        .optional()
        .map_err(|_| DAMAGED)?;
    if broken_reference.is_some() {
        return Err(DAMAGED.into());
    }
    let paths = asset_paths(&conn).map_err(|_| DAMAGED)?;
    if !paths.iter().all(|path| is_safe_asset_path(path)) {
        return Err("This file contains an unsafe image name and was not imported.".into());
    }
    count_library(&conn).map_err(|_| DAMAGED.into())
}

/// Stricter than the path resolver, because these names come from outside the
/// app and become file names on any OS. Matches `MANAGED_ASSET_PATH` in
/// `lib/utils/assetPath.ts`.
fn is_safe_asset_path(path: &str) -> bool {
    path.strip_prefix("assets/").is_some_and(|name| {
        !name.is_empty()
            && !name.starts_with('.')
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    })
}

/// Backs up the current data, then replaces it with the staged import.
pub(crate) fn apply_staged_import(
    conn: &mut Connection,
    data_dir: &Path,
) -> Result<ImportSummary, String> {
    let staged = staged_import_path(data_dir);
    if !staged.is_file() {
        return Err("Choose a file to import first.".into());
    }

    let backups = data_dir.join(BACKUPS_DIR_NAME);
    std::fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
    let backup = backups.join(format!(
        "before-import-{}.{EXPORT_EXTENSION}",
        chrono::Local::now().format("%Y-%m-%d_%H%M%S%3f")
    ));
    let backup_path = export_library(conn, data_dir, &backup)?.path;

    let old_paths = asset_paths(conn).map_err(|e| e.to_string())?;
    let mut written = Vec::new();
    let replaced = write_staged_images(&staged, data_dir, &mut written)
        .and_then(|()| replace_rows(conn, &staged));
    if let Err(e) = replaced {
        remove_asset_files(data_dir, &written);
        return Err(format!("Import failed, your data was not changed: {e}"));
    }

    let kept: HashSet<String> = asset_paths(conn)
        .map_err(|e| e.to_string())?
        .into_iter()
        .collect();
    let orphaned: Vec<String> = old_paths
        .into_iter()
        .filter(|path| !kept.contains(path))
        .collect();
    remove_asset_files(data_dir, &orphaned);
    discard_staged_import(data_dir);

    Ok(ImportSummary {
        counts: count_library(conn).map_err(|e| e.to_string())?,
        backup_path,
    })
}

/// Writes the staged images that are not on disk yet, recording each in
/// `written` so a failed import can remove them. Image names are UUIDs, so an
/// existing file already holds the same image.
fn write_staged_images(
    staged: &Path,
    data_dir: &Path,
    written: &mut Vec<String>,
) -> Result<(), String> {
    let source = Connection::open(staged).map_err(|e| e.to_string())?;
    // Only paths in `assets` were validated, so ignore any other stored file.
    let mut stmt = source
        .prepare(
            "SELECT file_path, bytes FROM export_assets
             WHERE file_path IN (SELECT file_path FROM assets)",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let file_path: String = row.get(0).map_err(|e| e.to_string())?;
        let dest = resolve_asset_disk_path_under(data_dir, &file_path)
            .ok_or_else(|| format!("unsafe image name {file_path}"))?;
        if dest.exists() {
            continue;
        }
        let bytes: Vec<u8> = row.get(1).map_err(|e| e.to_string())?;
        written.push(file_path);
        std::fs::write(&dest, bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn replace_rows(conn: &mut Connection, staged: &Path) -> Result<(), String> {
    with_attached(conn, staged, |conn| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Cascades to every table below and, through triggers, the search index.
        tx.execute("DELETE FROM main.main_sections", [])?;
        for table in DATA_TABLES {
            let columns = table_columns(&tx, table)?.join(", ");
            tx.execute(
                &format!(
                    "INSERT INTO main.{table} ({columns}) SELECT {columns} FROM incoming.{table}"
                ),
                [],
            )?;
        }
        tx.commit()
    })
}

// ── Shared helpers ──────────────────────────────────────────────────

/// Runs `work` with the database at `path` attached as `incoming`.
pub(crate) fn with_attached(
    conn: &mut Connection,
    path: &Path,
    work: impl FnOnce(&mut Connection) -> rusqlite::Result<()>,
) -> Result<(), String> {
    conn.execute("ATTACH DATABASE ?1 AS incoming", [path_str(path)?])
        .map_err(|e| e.to_string())?;
    let result = work(conn).map_err(|e| e.to_string());
    conn.execute_batch("DETACH DATABASE incoming").ok();
    result
}

pub(crate) fn table_columns(conn: &Connection, table: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare("SELECT name FROM pragma_table_info(?1, 'main')")?
        .query_map([table], |r| r.get(0))?
        .collect()
}

pub(crate) fn count_library(conn: &Connection) -> rusqlite::Result<LibraryCounts> {
    conn.query_row(
        "SELECT (SELECT COUNT(*) FROM main_sections), (SELECT COUNT(*) FROM subsections),
                (SELECT COUNT(*) FROM notes), (SELECT COUNT(*) FROM assets)",
        [],
        |r| {
            Ok(LibraryCounts {
                sections: r.get(0)?,
                subsections: r.get(1)?,
                notes: r.get(2)?,
                images: r.get(3)?,
            })
        },
    )
}

fn asset_paths(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    conn.prepare("SELECT DISTINCT file_path FROM assets")?
        .query_map([], |r| r.get(0))?
        .collect()
}

fn path_str(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| format!("unsupported characters in path {}", path.display()))
}
