use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

use super::commands::{check_db_integrity_conn, search_notes_conn};
use super::migration::CURRENT_VERSION;
use super::transfer::{
    apply_staged_import, count_library, export_library, stage_import, staged_import_path,
    with_export_extension, LibraryCounts, DATA_TABLES, EXPORT_APPLICATION_ID,
};

const NOW: &str = "2026-01-01T00:00:00Z";

/// A provisioned app data directory in its own temp folder.
struct Device {
    root: PathBuf,
    data_dir: PathBuf,
    conn: Connection,
}

impl Device {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("study-notes-move-{}", uuid::Uuid::new_v4()));
        let data_dir = root.join(super::APP_DIR_NAME);
        let conn = super::init_at(&data_dir).unwrap();
        Self {
            root,
            data_dir,
            conn,
        }
    }

    /// One section > subsection > note with one image, all named after `tag`.
    fn with_note(tag: &str) -> Self {
        let device = Self::new();
        device.add_note(tag);
        device
    }

    fn add_note(&self, tag: &str) {
        let c = &self.conn;
        c.execute(
            "INSERT INTO main_sections VALUES (?1, ?1, '#fff', ?2, ?2, 3)",
            params![tag, NOW],
        )
        .unwrap();
        c.execute(
            "INSERT INTO subsections VALUES (?1, ?1, ?1, ?2, ?2, 0)",
            params![tag, NOW],
        )
        .unwrap();
        c.execute(
            "INSERT INTO notes VALUES (?1, ?1, ?1, 'body ' || ?1, ?2, ?2, 0)",
            params![tag, NOW],
        )
        .unwrap();
        c.execute(
            "INSERT INTO assets VALUES (?1, ?1, 'assets/' || ?1 || '.png', '', ?2)",
            params![tag, NOW],
        )
        .unwrap();
        std::fs::write(self.image(tag), tag).unwrap();
    }

    fn image(&self, tag: &str) -> PathBuf {
        self.data_dir.join("assets").join(format!("{tag}.png"))
    }

    fn export(&self) -> PathBuf {
        let dest = self.root.join("export.studynotes");
        export_library(&self.conn, &self.data_dir, &dest).unwrap();
        dest
    }

    /// Exports, then lets `tamper` edit the exported file.
    fn export_tampered(&self, tamper: &str) -> PathBuf {
        let dest = self.export();
        Connection::open(&dest)
            .unwrap()
            .execute_batch(tamper)
            .unwrap();
        dest
    }

    fn search_hits(&self, term: &str) -> usize {
        search_notes_conn(&self.conn, term, None, None, 50)
            .unwrap()
            .len()
    }

    fn assert_still_has_only(&self, tag: &str) {
        let name: String = self
            .conn
            .query_row("SELECT group_concat(id) FROM notes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, tag);
        assert_eq!(self.search_hits(tag), 1);
        assert_eq!(std::fs::read_to_string(self.image(tag)).unwrap(), tag);
        assert_eq!(files_in(&self.data_dir.join("assets")), 1);
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.root).ok();
    }
}

fn files_in(dir: &Path) -> usize {
    std::fs::read_dir(dir).unwrap().count()
}

#[test]
fn import_replaces_rows_images_and_search_index() {
    let source = Device::with_note("alpha");
    let mut target = Device::with_note("omega");

    let incoming = stage_import(&source.export(), &target.data_dir).unwrap();
    assert_eq!(
        incoming,
        LibraryCounts {
            sections: 1,
            subsections: 1,
            notes: 1,
            images: 1
        }
    );
    target.assert_still_has_only("omega"); // staging alone changes nothing

    let summary = apply_staged_import(&mut target.conn, &target.data_dir).unwrap();

    assert_eq!(summary.counts, incoming);
    target.assert_still_has_only("alpha");
    assert_eq!(target.search_hits("omega"), 0);
    let order: i64 = target
        .conn
        .query_row("SELECT sort_order FROM main_sections", [], |r| r.get(0))
        .unwrap();
    assert_eq!(order, 3);
    assert!(
        check_db_integrity_conn(&target.conn, None)
            .unwrap()
            .is_healthy
    );
    assert!(!staged_import_path(&target.data_dir).exists());
}

#[test]
fn importing_the_automatic_backup_undoes_an_import() {
    let source = Device::with_note("alpha");
    let mut target = Device::with_note("omega");
    stage_import(&source.export(), &target.data_dir).unwrap();
    let summary = apply_staged_import(&mut target.conn, &target.data_dir).unwrap();

    stage_import(Path::new(&summary.backup_path), &target.data_dir).unwrap();
    apply_staged_import(&mut target.conn, &target.data_dir).unwrap();

    target.assert_still_has_only("omega");
}

#[test]
fn failed_import_keeps_existing_data() {
    let source = Device::with_note("alpha");
    let mut target = Device::with_note("omega");
    stage_import(&source.export(), &target.data_dir).unwrap();
    // Fails on the last table, after the old rows were deleted and the new
    // image was written.
    target
        .conn
        .execute_batch(
            "CREATE TRIGGER fail BEFORE INSERT ON assets
             BEGIN SELECT RAISE(ABORT, 'disk trouble'); END;",
        )
        .unwrap();

    let error = apply_staged_import(&mut target.conn, &target.data_dir).unwrap_err();

    assert!(error.contains("disk trouble"), "{error}");
    target.assert_still_has_only("omega");

    // The connection must be usable for a second attempt.
    target.conn.execute_batch("DROP TRIGGER fail").unwrap();
    apply_staged_import(&mut target.conn, &target.data_dir).unwrap();
    target.assert_still_has_only("alpha");
}

#[test]
fn export_reports_images_missing_from_disk() {
    let source = Device::with_note("alpha");
    std::fs::remove_file(source.image("alpha")).unwrap();
    let dest = source.root.join("export.studynotes");

    let summary = export_library(&source.conn, &source.data_dir, &dest).unwrap();

    assert_eq!(summary.missing_images, 1);
    assert_eq!(summary.counts.notes, 1);
}

#[test]
fn export_overwrites_an_earlier_export_and_leaves_no_partial_file() {
    let source = Device::with_note("alpha");
    source.export();
    source.add_note("beta");
    let dest = source.export();

    let target = Device::new();
    assert_eq!(stage_import(&dest, &target.data_dir).unwrap().notes, 2);
    // The data folder and the export itself.
    assert_eq!(files_in(&source.root), 2);
}

#[test]
fn rejects_files_that_cannot_be_imported() {
    let source = Device::with_note("alpha");
    let target = Device::with_note("omega");
    let assert_rejected = |file: &Path, expected: &str| {
        let error = stage_import(file, &target.data_dir).unwrap_err();
        assert!(error.contains(expected), "expected {expected:?}: {error}");
        assert!(!staged_import_path(&target.data_dir).exists());
        target.assert_still_has_only("omega");
    };

    let text = source.root.join("notes.studynotes");
    std::fs::write(&text, "not a database, just some text".repeat(100)).unwrap();
    assert_rejected(&text, "not a Study Notes export");

    let other_app = source.export_tampered("PRAGMA application_id = 7;");
    assert_rejected(&other_app, "not a Study Notes export");

    let newer = source.export_tampered(&format!(
        "UPDATE schema_version SET version = {};",
        CURRENT_VERSION + 1
    ));
    assert_rejected(&newer, "newer version");

    let orphans = source.export_tampered("PRAGMA foreign_keys = OFF; DELETE FROM subsections;");
    assert_rejected(&orphans, "damaged");

    let truncated = source.export();
    let bytes = std::fs::read(&truncated).unwrap();
    std::fs::write(&truncated, &bytes[..bytes.len() / 2]).unwrap();
    assert_rejected(&truncated, "damaged");
}

#[test]
fn rejects_unsafe_image_names() {
    let source = Device::with_note("alpha");
    let target = Device::new();
    for name in [
        "assets/../evil.png",
        "assets/a/b.png",
        "assets/C:evil.png",
        "assets/.hidden",
        "assets/",
        "/etc/passwd",
    ] {
        let file = source.export_tampered(&format!(
            "UPDATE assets SET file_path = '{name}';
             UPDATE export_assets SET file_path = '{name}';"
        ));
        let error = stage_import(&file, &target.data_dir).unwrap_err();
        assert!(error.contains("unsafe image name"), "{name}: {error}");
    }
}

#[test]
fn upgrades_files_from_an_older_schema() {
    let source = Device::with_note("alpha");
    let older = source.export_tampered(
        "DROP TRIGGER notes_fts_ai; DROP TRIGGER notes_fts_au; DROP TRIGGER notes_fts_ad;
         DROP TABLE notes_fts;
         UPDATE schema_version SET version = 2;",
    );
    let mut target = Device::new();

    stage_import(&older, &target.data_dir).unwrap();
    apply_staged_import(&mut target.conn, &target.data_dir).unwrap();

    target.assert_still_has_only("alpha");
}

#[test]
fn apply_without_a_staged_file_changes_nothing() {
    let mut target = Device::with_note("omega");
    assert!(apply_staged_import(&mut target.conn, &target.data_dir).is_err());
    target.assert_still_has_only("omega");
}

#[test]
fn quitting_before_confirming_discards_the_staged_file() {
    let source = Device::with_note("alpha");
    let target = Device::new();
    stage_import(&source.export(), &target.data_dir).unwrap();

    let reopened = super::init_at(&target.data_dir).unwrap();

    assert!(!staged_import_path(&target.data_dir).exists());
    assert_eq!(count_library(&reopened).unwrap().notes, 0);
}

#[test]
fn export_extension_is_added_without_overwriting() {
    let device = Device::new();
    let typed = device.root.join("my.notes");
    let completed = device.root.join("my.notes.studynotes");

    assert_eq!(with_export_extension(typed.clone()).unwrap(), completed);
    std::fs::write(&completed, "").unwrap();
    assert!(with_export_extension(typed).is_err());
    // The save dialog already confirmed overwriting a name typed in full.
    assert_eq!(with_export_extension(completed.clone()).unwrap(), completed);
}

/// Fails when a migration adds a table that exports would silently drop.
#[test]
fn data_tables_cover_the_whole_schema() {
    let device = Device::new();
    let mut tables: Vec<String> = device
        .conn
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table'
             AND name NOT LIKE 'notes_fts%' AND name <> 'schema_version'",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    tables.sort();
    let mut expected = DATA_TABLES.to_vec();
    expected.sort();
    assert_eq!(tables, expected);
}

#[test]
fn exports_are_marked_as_study_notes_files() {
    let file = Device::with_note("alpha");
    let id: i64 = Connection::open(file.export())
        .unwrap()
        .query_row("PRAGMA application_id", [], |r| r.get(0))
        .unwrap();
    assert_eq!(id, EXPORT_APPLICATION_ID);
}

// ── Databases created in the inner `study-notes/study-notes/` folder ──

/// Runs `sql` against a database in the folder the affected builds used.
fn misplace_database(device: &Device, sql: &str) {
    let inner = super::init_at(&device.data_dir.join(super::APP_DIR_NAME)).unwrap();
    inner.execute_batch(sql).unwrap();
}

const MISPLACED_NOTE: &str = "
    INSERT INTO main_sections VALUES ('inner', 'inner', '#fff', '2026-02-01', '2026-02-01', 0);
    INSERT INTO subsections VALUES ('inner', 'inner', 'inner', '2026-02-01', '2026-02-01', 0);
    INSERT INTO notes VALUES ('inner', 'inner', 'inner', 'misplaced', '2026-02-01', '2026-02-01', 0);";

#[test]
fn startup_adds_misplaced_notes_and_keeps_the_old_folder() {
    let device = Device::with_note("alpha");
    misplace_database(&device, MISPLACED_NOTE);

    let reopened = super::init_at(&device.data_dir).unwrap();

    assert_eq!(count_library(&reopened).unwrap().notes, 2);
    assert_eq!(device.search_hits("misplaced"), 1);
    assert_eq!(device.search_hits("alpha"), 1);
    assert!(!device.data_dir.join(super::APP_DIR_NAME).exists());
    let kept = std::fs::read_dir(device.data_dir.join("backups"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap();
    assert!(kept.path().join(super::DB_FILE_NAME).is_file());
}

#[test]
fn startup_keeps_the_newest_version_of_a_note_in_both_databases() {
    let device = Device::with_note("alpha");
    device.add_note("beta");
    misplace_database(
        &device,
        "INSERT INTO main_sections VALUES ('alpha', 'alpha', '#fff', '2026', '2025', 0);
         INSERT INTO subsections VALUES ('alpha', 'alpha', 'alpha', '2026', '2025', 0);
         INSERT INTO notes VALUES ('alpha', 'alpha', 'alpha', 'newer', '2026', '2026-06-01', 0),
                                  ('beta', 'alpha', 'beta', 'older', '2026', '2025-06-01', 0);",
    );

    super::init_at(&device.data_dir).unwrap();

    let contents: String = device
        .conn
        .query_row(
            "SELECT group_concat(content, '|' ORDER BY id) FROM notes",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(contents, "newer|body beta");
    assert_eq!(device.search_hits("newer"), 1);
}

#[test]
fn notes_deleted_after_the_merge_do_not_come_back() {
    let device = Device::new();
    misplace_database(&device, MISPLACED_NOTE);
    let reopened = super::init_at(&device.data_dir).unwrap();
    reopened.execute("DELETE FROM notes", []).unwrap();
    drop(reopened);

    let again = super::init_at(&device.data_dir).unwrap();

    assert_eq!(count_library(&again).unwrap().notes, 0);
}
