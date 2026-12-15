const assert = require('assert/strict');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dbModule = require('./database');
const { migrateLegacyData } = require('./data-dir');
const { parseFileList, POLL_INTERVAL_MS } = require('./clipboard');

const testDir = path.join(os.tmpdir(), `clipbook-test-${Date.now()}`);
const { db, imagesDir } = dbModule.initDatabase(testDir);

function trashIdFor(recordId) {
  return dbModule.getTrashRecords(db).find((item) => item.record_id === recordId)?.id;
}

try {
  const legacyDir = path.join(testDir, 'legacy-data');
  const renamedDir = path.join(testDir, 'renamed-data');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'settings.json'), '{}');
  const migration = migrateLegacyData(legacyDir, renamedDir);
  assert.equal(migration.migrated, true);
  assert.equal(fs.existsSync(path.join(renamedDir, 'settings.json')), true);
  assert.equal(fs.existsSync(legacyDir), false);

  const existingLegacy = path.join(testDir, 'existing-legacy');
  const existingCurrent = path.join(testDir, 'existing-current');
  fs.mkdirSync(existingLegacy);
  fs.mkdirSync(existingCurrent);
  fs.writeFileSync(path.join(existingLegacy, 'value.txt'), 'legacy');
  fs.writeFileSync(path.join(existingCurrent, 'value.txt'), 'current');
  migrateLegacyData(existingLegacy, existingCurrent);
  assert.equal(fs.readFileSync(path.join(existingCurrent, 'value.txt'), 'utf8'), 'current');

  assert.equal(POLL_INTERVAL_MS, 300);
  assert.deepEqual(
    parseFileList('file:///C:/Temp/a%20b.txt\r\nfile:///D:/c.txt'),
    ['C:\\Temp\\a b.txt', 'D:\\c.txt'],
  );
  const utf16Files = Buffer.from('C:\\Temp\\one.txt\0D:\\Temp\\two.txt\0', 'utf16le');
  assert.deepEqual(
    parseFileList(utf16Files),
    ['C:\\Temp\\one.txt', 'D:\\Temp\\two.txt'],
  );

  const textId = crypto.randomUUID();
  dbModule.addRecord(db, {
    id: textId,
    type: 'text',
    content: 'Hello world',
    sourceApp: 'test',
  });
  assert.equal(dbModule.getRecordById(db, textId).content, 'Hello world');
  assert.equal(dbModule.getRecords(db, { search: 'Hello' }).length, 1);

  dbModule.updateRecord(db, textId, { content: 'Updated text', note: 'keyword' });
  const updated = dbModule.getRecordById(db, textId);
  assert.equal(updated.content, 'Updated text');
  assert.equal(updated.note, 'keyword');
  assert.equal(dbModule.getRecords(db, { search: 'keyword' }).length, 1);

  dbModule.moveToTrash(db, textId);
  assert.equal(dbModule.getRecordById(db, textId), undefined);
  assert.ok(trashIdFor(textId));
  dbModule.restoreFromTrash(db, trashIdFor(textId));
  assert.equal(dbModule.getRecordById(db, textId).is_deleted, 0);

  dbModule.moveToTrash(db, textId);
  dbModule.permanentDelete(db, trashIdFor(textId));
  assert.equal(dbModule.getRecordById(db, textId), undefined);

  const externalFile = path.join(testDir, 'user-original.txt');
  fs.writeFileSync(externalFile, 'user data');
  const fileId = crypto.randomUUID();
  dbModule.addRecord(db, {
    id: fileId,
    type: 'file',
    content: externalFile,
    filePath: externalFile,
    fileName: 'user-original.txt',
  });
  dbModule.moveToTrash(db, fileId);
  dbModule.permanentDelete(db, trashIdFor(fileId));
  assert.equal(fs.existsSync(externalFile), true, 'external file must never be deleted');

  const ownedImage = path.join(imagesDir, 'owned.png');
  fs.writeFileSync(ownedImage, 'managed image');
  const imageId = crypto.randomUUID();
  dbModule.addRecord(db, {
    id: imageId,
    type: 'image',
    filePath: ownedImage,
    fileName: 'owned.png',
  });
  assert.equal(dbModule.getRecordById(db, imageId).managed_file, 1);
  dbModule.moveToTrash(db, imageId);
  dbModule.permanentDelete(db, trashIdFor(imageId));
  assert.equal(fs.existsSync(ownedImage), false, 'managed image should be removed');

  const oldId = crypto.randomUUID();
  dbModule.addRecord(db, { id: oldId, type: 'text', content: 'old record' });
  db.prepare("UPDATE records SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
    .run(oldId);
  assert.equal(
    dbModule.getRecords(db, { timeRange: 'today' }).some((record) => record.id === oldId),
    false,
  );

  for (let index = 0; index < 5; index += 1) {
    dbModule.addRecord(db, {
      id: crypto.randomUUID(),
      type: 'text',
      content: `trim-${index}`,
    });
  }
  dbModule.trimRecords(db, 2);
  assert.equal(dbModule.getRecordCount(db), 2);
  assert.equal(dbModule.getRecords(db, { limit: 1 }).length, 1);

  const paged = dbModule.getRecords(db, { limit: 1, offset: 1 });
  assert.equal(paged.length, 1);
  assert.notEqual(paged[0].id, dbModule.getRecords(db, { limit: 1 })[0].id);

  assert.deepEqual(dbModule.getStats(db), { records: 2, trash: 0 });

  const pinA = crypto.randomUUID();
  const pinB = crypto.randomUUID();
  dbModule.addRecord(db, { id: pinA, type: 'text', content: 'pin A' });
  dbModule.addRecord(db, { id: pinB, type: 'text', content: 'pin B' });
  dbModule.setRecordPinned(db, pinA, true, '2026-01-01T00:00:00.000Z');
  dbModule.setRecordPinned(db, pinB, true, '2026-01-02T00:00:00.000Z');

  const pinnedFirst = dbModule.getRecords(db, { limit: 5 });
  assert.deepEqual(
    pinnedFirst.slice(0, 2).map((record) => record.id),
    [pinB, pinA],
  );

  dbModule.moveToTrash(db, pinB);
  dbModule.restoreFromTrash(db, trashIdFor(pinB));
  assert.equal(dbModule.getRecordById(db, pinB).pinned, 1);
  assert.ok(dbModule.getRecordById(db, pinB).pinned_at);

  for (let index = 0; index < 4; index += 1) {
    dbModule.addRecord(db, {
      id: crypto.randomUUID(),
      type: 'text',
      content: `pin-trim-${index}`,
    });
  }
  dbModule.trimRecords(db, 3);
  const remaining = dbModule.getRecords(db, { limit: 20 });
  assert.equal(remaining.length, 3);
  assert.equal(remaining.filter((record) => record.pinned === 1).length, 2);
  assert.ok(remaining.some((record) => record.id === pinA));
  assert.ok(remaining.some((record) => record.id === pinB));

  const migrationDir = path.join(os.tmpdir(), `clipbook-migration-${Date.now()}`);
  fs.mkdirSync(migrationDir, { recursive: true });
  const migrationResult = spawnSync(
    process.execPath,
    [path.join(__dirname, 'migration.fixture.js'), '--no-sandbox'],
    {
      encoding: 'utf8',
      env: { ...process.env, CLIPBOOK_MIGRATION_TEST_DIR: migrationDir },
    },
  );
  fs.rmSync(migrationDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  assert.equal(
    migrationResult.status,
    0,
    migrationResult.stderr || migrationResult.stdout || 'migration fixture failed',
  );

  console.log('All database tests passed!');
} finally {
  db.close();
  fs.rmSync(testDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
