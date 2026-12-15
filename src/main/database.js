const Database = require('better-sqlite3');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let managedMediaDirs = [];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function isPathInside(parent, candidate) {
  const root = path.resolve(parent);
  const target = path.resolve(candidate);
  const relative = path.relative(root, target);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) &&
    relative !== '..' && !path.isAbsolute(relative);
}

function isManagedMediaPath(filePath) {
  if (!filePath) return false;
  return managedMediaDirs.some((dir) => isPathInside(dir, filePath));
}

// Only files created by the app may be removed. File-type records point at the
// user's original file and must never be deleted as a side effect of history
// cleanup.
function removeManagedMediaFile(filePath) {
  if (!isManagedMediaPath(filePath) || !fs.existsSync(filePath)) return null;
  fs.unlinkSync(filePath);
  return filePath;
}

function initDatabase(dataDir) {
  ensureDir(dataDir);

  const imagesDir = path.join(dataDir, 'images');
  const filesDir = path.join(dataDir, 'files');
  ensureDir(imagesDir);
  ensureDir(filesDir);
  managedMediaDirs = [imagesDir, filesDir];

  const dbPath = path.join(dataDir, 'data.db');
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      id           TEXT PRIMARY KEY,
      type         TEXT NOT NULL CHECK(type IN ('text','image','file')),
      content      TEXT,
      file_path    TEXT,
      file_name    TEXT,
      source_app   TEXT,
      note         TEXT DEFAULT '',
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL,
      is_deleted   INTEGER DEFAULT 0,
      managed_file INTEGER NOT NULL DEFAULT 0,
      pinned       INTEGER NOT NULL DEFAULT 0,
      pinned_at    TEXT
    );

    CREATE TABLE IF NOT EXISTS trash (
      id                  TEXT PRIMARY KEY,
      record_id           TEXT NOT NULL,
      type                TEXT NOT NULL,
      content             TEXT,
      file_path           TEXT,
      file_name           TEXT,
      source_app          TEXT,
      note                TEXT DEFAULT '',
      original_created_at TEXT NOT NULL,
      deleted_at          TEXT NOT NULL,
      managed_file        INTEGER NOT NULL DEFAULT 0,
      pinned              INTEGER NOT NULL DEFAULT 0,
      pinned_at           TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_records_created ON records(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_records_type_created ON records(type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_records_deleted ON records(is_deleted);
    CREATE INDEX IF NOT EXISTS idx_trash_deleted ON trash(deleted_at DESC);
  `);

  // Databases from v1 already contain the soft-delete column. Moving a record
  // to trash no longer keeps a duplicate tombstone in records.
  const recordColumns = db.prepare('PRAGMA table_info(records)').all();
  if (!recordColumns.some((column) => column.name === 'managed_file')) {
    db.exec("ALTER TABLE records ADD COLUMN managed_file INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE records SET managed_file = 1 WHERE type = 'image'");
  }
  if (!recordColumns.some((column) => column.name === 'pinned')) {
    db.exec('ALTER TABLE records ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!recordColumns.some((column) => column.name === 'pinned_at')) {
    db.exec('ALTER TABLE records ADD COLUMN pinned_at TEXT');
  }

  const trashColumns = db.prepare('PRAGMA table_info(trash)').all();
  if (!trashColumns.some((column) => column.name === 'managed_file')) {
    db.exec("ALTER TABLE trash ADD COLUMN managed_file INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE trash SET managed_file = 1 WHERE type = 'image'");
  }
  if (!trashColumns.some((column) => column.name === 'pinned')) {
    db.exec('ALTER TABLE trash ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!trashColumns.some((column) => column.name === 'pinned_at')) {
    db.exec('ALTER TABLE trash ADD COLUMN pinned_at TEXT');
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_records_pinned_created ON records(pinned DESC, created_at DESC)');
  db.prepare('DELETE FROM records WHERE is_deleted = 1').run();

  return { db, dataDir, imagesDir, filesDir };
}

function addRecord(db, { id, type, content, filePath, fileName, sourceApp }) {
  const now = new Date().toISOString();
  const managedFile = filePath && isManagedMediaPath(filePath) ? 1 : 0;
  db.prepare(`
    INSERT INTO records (
      id, type, content, file_path, file_name, source_app, created_at,
      updated_at, managed_file
    )
    VALUES (
      @id, @type, @content, @filePath, @fileName, @sourceApp, @now,
      @now, @managedFile
    )
  `).run({
    id,
    type,
    content: content || null,
    filePath: filePath || null,
    fileName: fileName || null,
    sourceApp: sourceApp || null,
    now,
    managedFile,
  });
  return { id };
}

function getRecords(db, { search, type, timeRange, limit, offset } = {}) {
  let sql = `
    SELECT
      id, type, substr(content, 1, 600) AS content, file_path, file_name,
      source_app, note, created_at, updated_at, is_deleted, pinned, pinned_at
    FROM records
    WHERE is_deleted = 0
  `;
  const params = {};

  if (type && type !== 'all') {
    sql += ' AND type = @type';
    params.type = type;
  }
  if (search) {
    sql += ' AND (content LIKE @search OR file_name LIKE @search OR note LIKE @search)';
    params.search = `%${search}%`;
  }
  if (timeRange) {
    const ranges = {
      today: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', 'start of day')",
      week: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')",
      month: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')",
    };
    if (ranges[timeRange]) {
      sql += ` AND created_at >= ${ranges[timeRange]}`;
    }
  }

  sql += `
    ORDER BY pinned DESC,
      CASE WHEN pinned = 1
        THEN COALESCE(pinned_at, created_at)
        ELSE created_at
      END DESC,
      created_at DESC
  `;

  const parsedLimit = Number(limit);
  if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
    params.limit = Math.min(Math.floor(parsedLimit), 500);
    sql += ' LIMIT @limit';
  } else if (offset != null) {
    sql += ' LIMIT -1';
  }

  const parsedOffset = Number(offset);
  if (Number.isFinite(parsedOffset) && parsedOffset > 0) {
    params.offset = Math.floor(parsedOffset);
    sql += ' OFFSET @offset';
  }

  return db.prepare(sql).all(params);
}

function getRecordById(db, id) {
  return db.prepare('SELECT * FROM records WHERE id = ? AND is_deleted = 0').get(id);
}

function getRecordCount(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM records WHERE is_deleted = 0').get().count;
}

function updateRecord(db, id, { content, note } = {}) {
  const now = new Date().toISOString();
  const fields = [];
  const params = { id, now };

  if (content !== undefined) {
    fields.push('content = @content');
    params.content = String(content);
  }
  if (note !== undefined) {
    fields.push('note = @note');
    params.note = String(note);
  }

  if (fields.length === 0) return { changed: false };

  fields.push('updated_at = @now');
  const result = db.prepare(`
    UPDATE records
    SET ${fields.join(', ')}
    WHERE id = @id AND is_deleted = 0
  `).run(params);
  return { changed: result.changes > 0 };
}

function setRecordPinned(db, id, pinned, now = new Date().toISOString()) {
  const result = db.prepare(`
    UPDATE records
    SET pinned = @pinned,
        pinned_at = @pinnedAt,
        updated_at = @now
    WHERE id = @id AND is_deleted = 0
  `).run({
    id,
    pinned: pinned ? 1 : 0,
    pinnedAt: pinned ? now : null,
    now,
  });
  return { changed: result.changes > 0 };
}

const moveToTrashTransaction = (db, id) => db.transaction(() => {
  const record = getRecordById(db, id);
  if (!record) throw new Error(`未找到记录: ${id}`);

  const trashId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO trash (
      id, record_id, type, content, file_path, file_name, source_app, note,
      original_created_at, deleted_at, managed_file, pinned, pinned_at
    )
    VALUES (
      @trashId, @recordId, @type, @content, @filePath, @fileName, @sourceApp,
      @note, @originalCreatedAt, @deletedAt, @managedFile, @pinned, @pinnedAt
    )
  `).run({
    trashId,
    recordId: record.id,
    type: record.type,
    content: record.content,
    filePath: record.file_path,
    fileName: record.file_name,
    sourceApp: record.source_app,
    note: record.note,
    originalCreatedAt: record.created_at,
    deletedAt: now,
    managedFile: record.managed_file,
    pinned: record.pinned,
    pinnedAt: record.pinned_at,
  });

  db.prepare('DELETE FROM records WHERE id = ?').run(id);
  return { trashId };
});

function moveToTrash(db, id) {
  return moveToTrashTransaction(db, id)();
}

function getTrashRecords(db) {
  return db.prepare('SELECT * FROM trash ORDER BY deleted_at DESC').all();
}

const restoreFromTrashTransaction = (db, trashId) => db.transaction(() => {
  const trashRecord = db.prepare('SELECT * FROM trash WHERE id = ?').get(trashId);
  if (!trashRecord) throw new Error(`回收站中未找到记录: ${trashId}`);

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO records (
      id, type, content, file_path, file_name, source_app, note, created_at,
      updated_at, is_deleted, managed_file, pinned, pinned_at
    )
    VALUES (
      @id, @type, @content, @filePath, @fileName, @sourceApp, @note,
      @originalCreatedAt, @now, 0, @managedFile, @pinned, @pinnedAt
    )
  `).run({
    id: trashRecord.record_id,
    type: trashRecord.type,
    content: trashRecord.content,
    filePath: trashRecord.file_path,
    fileName: trashRecord.file_name,
    sourceApp: trashRecord.source_app,
    note: trashRecord.note,
    originalCreatedAt: trashRecord.original_created_at,
    now,
    managedFile: trashRecord.managed_file,
    pinned: trashRecord.pinned,
    pinnedAt: trashRecord.pinned_at,
  });

  db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  return { recordId: trashRecord.record_id };
});

function restoreFromTrash(db, trashId) {
  return restoreFromTrashTransaction(db, trashId)();
}

function permanentDelete(db, trashId) {
  const trashRecord = db.prepare('SELECT * FROM trash WHERE id = ?').get(trashId);
  if (!trashRecord) throw new Error(`回收站中未找到记录: ${trashId}`);

  const deletedFile = removeManagedMediaFile(trashRecord.file_path);
  db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  return { deletedFiles: deletedFile ? [deletedFile] : [] };
}

function emptyTrash(db) {
  const allTrash = getTrashRecords(db);
  const deletedFiles = [];

  for (const item of allTrash) {
    const deletedFile = removeManagedMediaFile(item.file_path);
    if (deletedFile) deletedFiles.push(deletedFile);
  }

  db.prepare('DELETE FROM trash').run();
  return { deletedFiles };
}

function getStats(db) {
  const records = db.prepare(
    'SELECT COUNT(*) AS count FROM records WHERE is_deleted = 0'
  ).get().count;
  const trash = db.prepare('SELECT COUNT(*) AS count FROM trash').get().count;
  return { records, trash };
}

function deleteOldestRecords(db, count) {
  const requested = Math.max(0, Math.floor(Number(count) || 0));
  if (requested === 0) return { deletedFiles: [], deletedRecords: 0 };

  const oldest = db.prepare(`
    SELECT id, file_path
    FROM records
    WHERE is_deleted = 0 AND pinned = 0
    ORDER BY created_at ASC
    LIMIT ?
  `).all(requested);

  const deletedFiles = [];
  for (const record of oldest) {
    const deletedFile = removeManagedMediaFile(record.file_path);
    if (deletedFile) deletedFiles.push(deletedFile);
  }

  if (oldest.length > 0) {
    const ids = oldest.map((record) => record.id);
    db.prepare(`DELETE FROM records WHERE id IN (${ids.map(() => '?').join(',')})`)
      .run(...ids);
  }

  return { deletedFiles, deletedRecords: oldest.length };
}

function trimRecords(db, maxRecords) {
  const maximum = Math.max(0, Math.floor(Number(maxRecords) || 0));
  if (maximum === 0) return { deletedFiles: [], deletedRecords: 0 };
  const excess = getRecordCount(db) - maximum;
  return excess > 0
    ? deleteOldestRecords(db, excess)
    : { deletedFiles: [], deletedRecords: 0 };
}

module.exports = {
  initDatabase,
  addRecord,
  getRecords,
  getRecordById,
  updateRecord,
  setRecordPinned,
  moveToTrash,
  getTrashRecords,
  restoreFromTrash,
  permanentDelete,
  emptyTrash,
  getStats,
  getRecordCount,
  deleteOldestRecords,
  trimRecords,
  isManagedMediaPath,
};
