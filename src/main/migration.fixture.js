const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { app } = require('electron');
const dbModule = require('./database');

app.commandLine.appendSwitch('no-sandbox');

app.whenReady().then(() => {
  const dir = process.env.CLIPBOOK_MIGRATION_TEST_DIR;
  try {
    if (!dir) throw new Error('CLIPBOOK_MIGRATION_TEST_DIR is required');
    const legacyDb = new Database(path.join(dir, 'data.db'));
    legacyDb.exec(`
      CREATE TABLE records (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, content TEXT, file_path TEXT,
        file_name TEXT, source_app TEXT, note TEXT DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        is_deleted INTEGER DEFAULT 0
      );
      CREATE TABLE trash (
        id TEXT PRIMARY KEY, record_id TEXT NOT NULL, type TEXT NOT NULL,
        content TEXT, file_path TEXT, file_name TEXT, source_app TEXT,
        note TEXT DEFAULT '', original_created_at TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );
      INSERT INTO records
        (id, type, content, created_at, updated_at, is_deleted)
      VALUES ('legacy-row', 'text', 'keep me', '2026-01-01', '2026-01-01', 0);
    `);
    legacyDb.close();

    const migrated = dbModule.initDatabase(dir);
    const recordColumns = migrated.db.prepare('PRAGMA table_info(records)').all()
      .map((column) => column.name);
    const trashColumns = migrated.db.prepare('PRAGMA table_info(trash)').all()
      .map((column) => column.name);
    assert.ok(recordColumns.includes('pinned'));
    assert.ok(recordColumns.includes('pinned_at'));
    assert.ok(trashColumns.includes('pinned'));
    assert.ok(trashColumns.includes('pinned_at'));
    assert.equal(dbModule.getRecordById(migrated.db, 'legacy-row').content, 'keep me');
    migrated.db.close();
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
