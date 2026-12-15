const assert = require('assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { clipboard } = require('electron');
const dbModule = require('./database');
const { ClipboardMonitor } = require('./clipboard');
const { createRecordActions } = require('./record-actions');
const { trayPreview } = require('./tray');
const { validateRecordId, validateBoolean } = require('./ipc-handlers');

async function runTests() {
  const dir = path.join(os.tmpdir(), `clipbook-actions-${Date.now()}`);
  const { db, imagesDir, filesDir } = dbModule.initDatabase(dir);

  try {
    const calls = [];
    const actions = createRecordActions({
      db,
      pasteKeystroke: async () => {
        calls.push('paste');
        return true;
      },
      waitForFocus: async () => undefined,
    });

    const textId = crypto.randomUUID();
    dbModule.addRecord(db, {
      id: textId,
      type: 'text',
      content: 'action text',
    });
    assert.deepEqual(await actions.copy(textId), { ok: true, copied: true });
    assert.equal(await clipboard.readText(), 'action text');
    assert.deepEqual(
      await actions.choose(textId, { paste: true }),
      { ok: true, copied: true, pasted: true },
    );
    assert.equal(calls.length, 1);

    const fileId = crypto.randomUUID();
    dbModule.addRecord(db, {
      id: fileId,
      type: 'file',
      content: 'C:\\Temp\\example.txt',
      filePath: 'C:\\Temp\\example.txt',
      fileName: 'example.txt',
    });
    assert.equal((await actions.copy(fileId)).ok, true);
    assert.equal(await clipboard.readText(), 'C:\\Temp\\example.txt');

    const imagePath = path.join(imagesDir, 'one.png');
    fs.copyFileSync(
      path.join(__dirname, '..', '..', 'assets', 'icon.png'),
      imagePath,
    );
    const imageId = crypto.randomUUID();
    dbModule.addRecord(db, {
      id: imageId,
      type: 'image',
      filePath: imagePath,
      fileName: 'one.png',
    });
    assert.equal((await actions.copy(imageId)).ok, true);
    const clipboardItems = await clipboard.read();
    assert.ok(clipboardItems.some((item) => item.types.includes('image/png')));

    const emitted = [];
    const monitor = new ClipboardMonitor(
      db,
      imagesDir,
      filesDir,
      async (record) => emitted.push(record),
    );
    await monitor._checkClipboard();
    assert.equal(emitted.at(-1).type, 'image');
    await clipboard.writeText('monitor text');
    await monitor._checkClipboard();
    assert.equal(emitted.at(-1).content, 'monitor text');

    assert.equal((await actions.choose('missing', { paste: false })).ok, false);

    assert.throws(() => validateRecordId(''), /无效的记录 ID/);
    assert.throws(() => validateRecordId('x'.repeat(129)), /无效的记录 ID/);
    assert.equal(validateBoolean(undefined, true), true);
    assert.equal(validateBoolean(false, true), false);
    assert.throws(() => validateBoolean('yes', true), /无效的布尔参数/);
    assert.equal(
      trayPreview({ type: 'text', content: 'tray preview', pinned: 1 }),
      '📌 tray preview',
    );

    console.log('Record action tests passed!');
  } finally {
    db.close();
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
}

module.exports = runTests;
