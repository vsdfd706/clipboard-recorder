# Quick Launcher and Pinned Clips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a keyboard-first global quick launcher, pinned records, and recent-record tray actions to 剪贴簿.

**Architecture:** Extend the SQLite record model with pin metadata, centralize clipboard copy and native paste actions, add a second hidden Electron window for quick search, and have the main window and tray subscribe to record-change notifications.

**Tech Stack:** Electron 45, better-sqlite3 13, vanilla ES modules, Node test assertions, PowerShell `WScript.Shell` on Windows, `osascript` on macOS, `xdotool` on Linux.

**Spec:** `docs/superpowers/specs/2026-12-15-quick-launcher-design.md`

## Global Constraints

- Default global shortcut: `CommandOrControl+Shift+Space`.
- Quick window: 680×520, frameless, always on top, hidden from taskbar.
- Quick results: maximum 50 records.
- `Enter` pastes, `Shift+Enter` copies only, `Esc` hides.
- Tray recent submenu: newest 5 records.
- Pinned records are never removed by `maxRecords` cleanup.
- Record IDs passed over IPC must be strings of 1–128 characters.
- Boolean IPC arguments must be explicitly boolean.
- Do not add new runtime dependencies.

---

### Task 1: Add pinned-record data support

**Files:**
- Modify: `src/main/database.js`
- Modify: `src/main/database.test.js`

**Interfaces:**
- Produces: `setRecordPinned(db, id, pinned, now?) -> { changed: boolean }`
- Extends `getRecords()` results with `pinned` and `pinned_at`.
- `addRecord()`, `moveToTrash()`, and `restoreFromTrash()` preserve `pinned`/`pinned_at`.

- [ ] **Step 1: Add failing database tests**

Add assertions inside the existing `try` block of `src/main/database.test.js`:

```js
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

for (let i = 0; i < 4; i += 1) {
  dbModule.addRecord(db, {
    id: crypto.randomUUID(),
    type: 'text',
    content: `pin-trim-${i}`,
  });
}
dbModule.trimRecords(db, 3);
const remaining = dbModule.getRecords(db, { limit: 20 });
assert.equal(remaining.filter((record) => record.pinned === 1).length, 2);
assert.ok(remaining.some((record) => record.id === pinA));
assert.ok(remaining.some((record) => record.id === pinB));
```

- [ ] **Step 2: Run tests and verify failure**

Run:

```powershell
npm test
```

Expected: FAIL because `setRecordPinned` is not exported and the pin columns do not exist.

- [ ] **Step 3: Add migrations and pin functions**

In `initDatabase()` add these columns to the new-table definitions and migration checks:

```sql
pinned INTEGER NOT NULL DEFAULT 0,
pinned_at TEXT
```

Use `PRAGMA table_info(records)` and `PRAGMA table_info(trash)` to add missing columns with:

```sql
ALTER TABLE records ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE records ADD COLUMN pinned_at TEXT;
ALTER TABLE trash ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trash ADD COLUMN pinned_at TEXT;
```

Add the exported function:

```js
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
```

Include `pinned, pinned_at` in `getRecords()` and change sorting to:

```sql
ORDER BY pinned DESC,
  CASE WHEN pinned = 1
    THEN COALESCE(pinned_at, created_at)
    ELSE created_at
  END DESC,
  created_at DESC
```

Copy `pinned` and `pinned_at` through `moveToTrash()` and `restoreFromTrash()`. In `deleteOldestRecords()` add `AND pinned = 0` to the selection query.

Export `setRecordPinned`.

- [ ] **Step 4: Run tests and commit**

Run `npm test`. Expected: PASS.

```powershell
git add src/main/database.js src/main/database.test.js
git commit -m "feat: add pinned record storage"
```

---

### Task 2: Centralize copy and paste record actions

**Files:**
- Create: `src/main/paste.js`
- Create: `src/main/record-actions.js`
- Create: `src/main/record-actions.test.js`
- Modify: `src/main/run-tests.js`
- Modify: `src/main/ipc-handlers.js`

**Interfaces:**
- Produces: `sendPasteKeystroke(platform = process.platform) -> Promise<boolean>`
- Produces: `createRecordActions({ db, pasteKeystroke, waitForFocus })`
- `recordActions.copy(id) -> Promise<{ ok, copied?, error? }>`
- `recordActions.choose(id, { paste = true, onCopied? }) -> Promise<{ ok, copied?, pasted?, warning?, error? }>`
- Produces: `validateRecordId(value)` and `validateBoolean(value, fallback)`

- [ ] **Step 1: Add failing action tests**

Create `src/main/record-actions.test.js` using a temporary database and an injected keystroke function:

```js
const assert = require('assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { clipboard, nativeImage } = require('electron');
const dbModule = require('./database');
const { createRecordActions } = require('./record-actions');
const { validateRecordId, validateBoolean } = require('./ipc-handlers');

const dir = path.join(os.tmpdir(), `clipbook-actions-${Date.now()}`);
const { db, imagesDir } = dbModule.initDatabase(dir);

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
  assert.equal(clipboard.readText(), 'action text');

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
  assert.equal(clipboard.readText(), 'C:\\Temp\\example.txt');

  const png = nativeImage
    .createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZPwAAAABJRU5ErkJggg==')
    .toPNG();
  const imagePath = path.join(imagesDir, 'one.png');
  fs.writeFileSync(imagePath, png);
  const imageId = crypto.randomUUID();
  dbModule.addRecord(db, {
    id: imageId,
    type: 'image',
    filePath: imagePath,
    fileName: 'one.png',
  });
  assert.equal((await actions.copy(imageId)).ok, true);
  assert.equal(clipboard.readImage().isEmpty(), false);
  assert.equal((await actions.choose('missing', { paste: false })).ok, false);

  assert.throws(() => validateRecordId(''), /无效的记录 ID/);
  assert.throws(() => validateRecordId('x'.repeat(129)), /无效的记录 ID/);
  assert.equal(validateBoolean(undefined, true), true);
  assert.equal(validateBoolean(false, true), false);
  assert.throws(() => validateBoolean('yes', true), /无效的布尔参数/);
} finally {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Record action tests passed!');
```

Update `src/main/run-tests.js` to require both `./database.test` and `./record-actions.test`.

- [ ] **Step 2: Run test and verify failure**

Run `npm test`. Expected: FAIL because `paste.js` and `record-actions.js` do not exist.

- [ ] **Step 3: Implement paste helpers**

Create `src/main/paste.js` using `execFile` with static command arguments only:

```js
const { execFile } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);

async function sendPasteKeystroke(platform = process.platform) {
  try {
    if (platform === 'win32') {
      await run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "(New-Object -ComObject WScript.Shell).SendKeys('^v')",
      ], { timeout: 3000, windowsHide: true });
      return true;
    }
    if (platform === 'darwin') {
      await run('osascript', [
        '-e',
        'tell application "System Events" to keystroke "v" using command down',
      ], { timeout: 3000 });
      return true;
    }
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

module.exports = { sendPasteKeystroke };
```

Create `src/main/record-actions.js`:

```js
const { clipboard, nativeImage } = require('electron');
const fs = require('fs');
const dbModule = require('./database');
const { sendPasteKeystroke } = require('./paste');

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function createRecordActions({
  db,
  pasteKeystroke = sendPasteKeystroke,
  waitForFocus = () => wait(140),
}) {
  function copy(id) {
    const record = dbModule.getRecordById(db, id);
    if (!record) return { ok: false, error: '记录未找到' };

    if (record.type === 'text') {
      clipboard.writeText(record.content || '');
    } else if (record.type === 'image' && record.file_path) {
      if (!fs.existsSync(record.file_path)) {
        return { ok: false, error: '图片文件已丢失' };
      }
      const image = nativeImage.createFromPath(record.file_path);
      if (image.isEmpty()) return { ok: false, error: '图片无法读取' };
      clipboard.writeImage(image);
    } else if (record.type === 'file') {
      clipboard.writeText(record.content || record.file_path || '');
    } else {
      return { ok: false, error: '不支持该记录类型' };
    }
    return { ok: true, copied: true };
  }

  async function choose(id, { paste = true, onCopied } = {}) {
    const copied = copy(id);
    if (!copied.ok || !paste) return copied;

    if (onCopied) await onCopied();
    await waitForFocus();
    const pasted = await pasteKeystroke();
    return pasted
      ? { ok: true, copied: true, pasted: true }
      : {
        ok: true,
        copied: true,
        pasted: false,
        warning: '内容已复制，但无法自动发送粘贴快捷键',
      };
  }

  return { copy, choose };
}

module.exports = { createRecordActions };
```

Replace the inline clipboard logic in `ipc-handlers.js` with `recordActions.copy(id)`. In `index.js`:

```js
const recordActions = createRecordActions({ db });
registerIpcHandlers({
  db,
  monitor,
  settings,
  getWin: () => win,
  saveSettings,
  applySetting,
  recordActions,
});
```

Export validation helpers and reuse them in every new handler:

```js
function validateRecordId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
    throw new Error('无效的记录 ID');
  }
}

function validateBoolean(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error('无效的布尔参数');
  return value;
}
```

Replace the existing `assertRecordId` calls with `validateRecordId`.

- [ ] **Step 4: Run tests and commit**

Run `npm test`. Expected: PASS.

```powershell
git add src/main/paste.js src/main/record-actions.js src/main/record-actions.test.js src/main/run-tests.js src/main/ipc-handlers.js src/main/index.js
git commit -m "feat: centralize clipboard actions and native paste"
```

---

### Task 3: Implement the quick-search window and global shortcut

**Files:**
- Create: `src/main/quick-search.js`
- Modify: `src/main/index.js`
- Modify: `src/main/ipc-handlers.js`
- Modify: `src/preload/index.js`

**Interfaces:**
- Produces: `createQuickSearchController({ preloadPath, htmlPath, iconPath, accelerator })`
- Controller methods: `show()`, `hide()`, `refresh()`, `register()`, `unregister()`, `getWindow()`
- IPC: `records:set-pinned`, `quick:hide`, `quick:choose`

- [ ] **Step 1: Implement quick window controller**

Create `src/main/quick-search.js` with one hidden BrowserWindow:

```js
const { app, BrowserWindow, globalShortcut } = require('electron');
const path = require('path');

function createQuickSearchController({ preloadPath, htmlPath, iconPath, accelerator }) {
  let win = null;
  let registered = false;

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;
    win = new BrowserWindow({
      width: 680,
      height: 520,
      minWidth: 680,
      minHeight: 520,
      maxWidth: 680,
      maxHeight: 520,
      show: false,
      frame: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      movable: true,
      icon: iconPath,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.loadFile(htmlPath);
    win.on('blur', () => hide());
    win.on('close', (event) => {
      if (!app.isQuitting && !win.isDestroyed()) {
        event.preventDefault();
        win.hide();
      }
    });
    return win;
  }

  function show() {
    const target = ensureWindow();
    target.center();
    target.show();
    target.focus();
    if (!target.webContents.isLoading()) {
      target.webContents.send('quick:shown');
    } else {
      target.webContents.once('did-finish-load', () => {
        target.webContents.send('quick:shown');
      });
    }
  }

  function hide() {
    if (win && !win.isDestroyed()) win.hide();
  }

  function refresh() {
    if (win && !win.isDestroyed() && win.isVisible()) {
      win.webContents.send('quick:shown');
    }
  }

  function register() {
    if (registered) return true;
    registered = globalShortcut.register(accelerator, show);
    return registered;
  }

  function unregister() {
    if (registered) globalShortcut.unregister(accelerator);
    registered = false;
  }

  return {
    show,
    hide,
    refresh,
    register,
    unregister,
    getWindow: () => (win && !win.isDestroyed() ? win : null),
  };
}

module.exports = { createQuickSearchController };
```

Create it in `bootstrap()` after the main window. Use paths:

- preload: `src/preload/index.js`
- html: `src/renderer/quick.html`
- accelerator: `CommandOrControl+Shift+Space`

Call `quickSearch.register()` and log a warning if it returns false. Call `quickSearch.unregister()` in `before-quit`.

- [ ] **Step 2: Extend preload**

Add to `window.clipboardAPI`:

```js
setRecordPinned: (id, pinned) =>
  ipcRenderer.invoke('records:set-pinned', id, pinned),
chooseQuickRecord: (id, options = {}) =>
  ipcRenderer.invoke('quick:choose', id, {
    paste: options.paste !== false,
  }),
hideQuickWindow: () => ipcRenderer.invoke('quick:hide'),
onQuickShown: (callback) => {
  const listener = () => callback();
  ipcRenderer.on('quick:shown', listener);
  return () => ipcRenderer.removeListener('quick:shown', listener);
},
onRecordsChanged: (callback) => {
  const listener = () => callback();
  ipcRenderer.on('records:changed', listener);
  return () => ipcRenderer.removeListener('records:changed', listener);
},
onQuickActionCompleted: (callback) => {
  const listener = (_event, result) => callback(result);
  ipcRenderer.on('quick:action-completed', listener);
  return () => ipcRenderer.removeListener('quick:action-completed', listener);
},
```

- [ ] **Step 3: Add IPC handlers**

In `registerIpcHandlers()` accept `quickSearch`, `recordActions`, and `onRecordsChanged`.

Add:

```js
ipcMain.handle('records:set-pinned', (_event, id, pinned) => {
  validateRecordId(id);
  if (typeof pinned !== 'boolean') return { ok: false, error: '无效的置顶状态' };
  const result = dbModule.setRecordPinned(db, id, pinned);
  if (!result.changed) return { ok: false, error: '记录未找到' };
  onRecordsChanged();
  return { ok: true, pinned };
});

ipcMain.handle('quick:hide', () => {
  quickSearch.hide();
  return { ok: true };
});

ipcMain.handle('quick:choose', async (_event, id, options = {}) => {
  try {
    validateRecordId(id);
    const paste = validateBoolean(options.paste, true);
    const result = await recordActions.choose(id, {
      paste,
      onCopied: paste ? () => quickSearch.hide() : undefined,
    });
    for (const win of [getWin(), quickSearch.getWindow()]) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('quick:action-completed', result);
      }
    }
    if (paste && !result.pasted) {
      const win = getWin();
      if (win && !win.isDestroyed()) {
        win.webContents.send('quick:paste-fallback', result.warning);
      }
    }
    return result;
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
```

Update delete/restore/permanent/empty handlers to call `onRecordsChanged()` after success.

- [ ] **Step 4: Add record-change fan-out and run syntax check**

In `index.js` add:

```js
let quickSearch = null;

function notifyRecordsChanged() {
  sendToRenderer('records:changed');
  quickSearch?.refresh();
  refreshTray();
}
```

Call it after new records, setting changes that trim records, pin changes, deletes, restores, permanent deletes, and empty-trash.

Run `npm run check`. Expected: PASS.

```powershell
git add src/main/quick-search.js src/main/index.js src/main/ipc-handlers.js src/preload/index.js
git commit -m "feat: add quick search window controller"
```

---

### Task 4: Build the quick-search renderer

**Files:**
- Create: `src/renderer/quick.html`
- Create: `src/renderer/styles/quick.css`
- Create: `src/renderer/scripts/quick.js`
- Create: `tests/quick-preload.js`
- Modify: `tests/renderer-smoke.js`

**Interfaces:**
- Consumes: `onQuickShown`, `chooseQuickRecord`, `hideQuickWindow`, `getRecords`.
- Quick window search request:

```js
{ search: query, type: 'all', timeRange: 'all', limit: 50 }
```

- [ ] **Step 1: Create quick window HTML and CSS**

`quick.html` contains:

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:">
  <title>快速搜索</title>
  <link rel="stylesheet" href="styles/quick.css">
</head>
<body>
  <main id="quick-shell">
    <div class="quick-search">
      <span aria-hidden="true">🔍</span>
      <input id="quick-input" type="search" autocomplete="off"
             placeholder="搜索剪贴簿历史...">
    </div>
    <div id="quick-status">输入关键词查找记录</div>
    <div id="quick-results" role="listbox"></div>
    <footer>
      <span>↑↓ 选择</span>
      <span>Enter 粘贴</span>
      <span>Shift+Enter 仅复制</span>
      <span>Esc 关闭</span>
    </footer>
    <div id="quick-toast" role="status"></div>
  </main>
  <script type="module" src="scripts/quick.js"></script>
</body>
</html>
```

`quick.css` uses the existing theme variables by reusing definitions copied from `main.css` for root/dark tokens, with:

- Fixed 680×520 shell
- 16px rounded corners and shadow
- 56px search row
- Flexible scrollable result list
- Active row using `var(--accent-light)`
- Footer and toast styles
- `body` transparent and overflow hidden

- [ ] **Step 2: Create quick renderer logic**

Create `quick.js` with:

```js
const input = document.getElementById('quick-input');
const resultsEl = document.getElementById('quick-results');
const statusEl = document.getElementById('quick-status');
const toastEl = document.getElementById('quick-toast');

let records = [];
let selectedIndex = 0;
let requestId = 0;
let toastTimer = null;

const TYPE_ICON = { text: '📝', image: '🖼️', file: '📎' };

function preview(record) {
  if (record.type === 'text') {
    return (record.content || '').replace(/\s+/g, ' ').trim() || '[空白文本]';
  }
  return `[${record.type === 'image' ? '图片' : '文件'}] ${record.file_name || ''}`;
}

function render() {
  resultsEl.replaceChildren();
  const fragment = document.createDocumentFragment();
  records.forEach((record, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `quick-item${index === selectedIndex ? ' active' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(index === selectedIndex));
    const icon = document.createElement('span');
    icon.textContent = record.pinned ? '📌' : TYPE_ICON[record.type] || '📄';
    const text = document.createElement('span');
    text.className = 'quick-preview';
    text.textContent = preview(record).substring(0, 180);
    row.append(icon, text);
    row.addEventListener('mouseenter', () => {
      selectedIndex = index;
      updateSelection();
    });
    row.addEventListener('click', () => void choose(index, false));
    fragment.append(row);
  });
  resultsEl.append(fragment);
  updateSelection();
}

function updateSelection() {
  resultsEl.querySelectorAll('.quick-item').forEach((row, index) => {
    row.classList.toggle('active', index === selectedIndex);
    row.setAttribute('aria-selected', String(index === selectedIndex));
  });
}

async function search() {
  const token = ++requestId;
  const rows = await window.clipboardAPI.getRecords({
    search: input.value.trim(),
    type: 'all',
    timeRange: 'all',
    limit: 50,
  });
  if (token !== requestId) return;
  records = rows;
  selectedIndex = 0;
  statusEl.textContent = records.length === 0
    ? '没有找到记录'
    : `找到 ${records.length} 条记录`;
  render();
}

async function choose(index = selectedIndex, copyOnly = false) {
  const record = records[index];
  if (!record) return;
  const result = await window.clipboardAPI.chooseQuickRecord(record.id, {
    paste: !copyOnly,
  });
  if (!result.ok) {
    showToast(result.error || '操作失败');
    return;
  }
  if (copyOnly) await window.clipboardAPI.hideQuickWindow();
}

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
}

function reset() {
  input.value = '';
  selectedIndex = 0;
  input.focus();
  void search();
}

input.addEventListener('input', () => void search());
input.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectedIndex = Math.min(selectedIndex + 1, records.length - 1);
    updateSelection();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectedIndex = Math.max(selectedIndex - 1, 0);
    updateSelection();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    void choose(selectedIndex, event.shiftKey);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    void window.clipboardAPI.hideQuickWindow();
  }
});

window.clipboardAPI.onQuickShown(reset);
window.clipboardAPI.onRecordsChanged(() => void search());
window.clipboardAPI.onQuickActionCompleted((result) => {
  if (!result.ok) showToast(result.error || '操作失败');
  else if (result.warning) showToast(result.warning);
});
void search();
```

- [ ] **Step 3: Add quick-window smoke test**

Create `tests/quick-preload.js` that returns two records, the first pinned, and records `chooseQuickRecord` calls in `window.__quickChoices`.

Extend `tests/renderer-smoke.js` to open `quick.html` in a second hidden window and assert:

```js
assert.equal(result.quickRowCount, 2);
assert.match(result.quickFirstText, /置顶|pin/i);
assert.match(result.quickStatus, /2 条/);
```

Also dispatch `ArrowDown` and `Enter` inside the quick page and assert the preload recorded `{ id: secondRecordId, paste: true }`.

- [ ] **Step 4: Run renderer smoke test and commit**

Run `npm run test:renderer`. Expected: PASS.

```powershell
git add src/renderer/quick.html src/renderer/styles/quick.css src/renderer/scripts/quick.js tests/quick-preload.js tests/renderer-smoke.js
git commit -m "feat: build quick search renderer"
```

---

### Task 5: Add pin controls to the main window

**Files:**
- Modify: `src/renderer/index.html`
- Modify: `src/renderer/scripts/detail.js`
- Modify: `src/renderer/scripts/list.js`
- Modify: `src/renderer/scripts/app.js`
- Modify: `src/renderer/styles/main.css`

**Interfaces:**
- Consumes: `setRecordPinned(id, pinned)` and `onRecordsChanged(callback)`.

- [ ] **Step 1: Add detail pin button**

Add before the copy button:

```html
<button id="btn-pin-record" class="btn" type="button">📌 置顶</button>
```

- [ ] **Step 2: Wire detail pin action**

In `detail.js`:

- Add `const pinButton = document.getElementById('btn-pin-record');`
- On `showDetail()` set:

```js
pinButton.textContent = record.pinned ? '📍 取消置顶' : '📌 置顶';
pinButton.dataset.pinned = String(Boolean(record.pinned));
```

- Add click handler:

```js
pinButton.addEventListener('click', async () => {
  if (!currentRecord) return;
  const nextPinned = !Boolean(currentRecord.pinned);
  const result = await window.clipboardAPI.setRecordPinned(currentRecord.id, nextPinned);
  if (!result.ok) {
    setSaveStatus(result.error || '置顶失败', 'error');
    return;
  }
  currentRecord.pinned = nextPinned ? 1 : 0;
  pinButton.textContent = nextPinned ? '📍 取消置顶' : '📌 置顶';
  pinButton.dataset.pinned = String(nextPinned);
  setSaveStatus(nextPinned ? '已置顶' : '已取消置顶', 'success', 1500);
});
```

Guard pinning before `showDetail()` has selected a record.

- [ ] **Step 3: Add list pin marker and context action**

In `list.js` keep `const recordsById = new Map()` populated by `renderList()`.

When creating a record row, add a pin span when `record.pinned` is truthy:

```js
if (record.pinned) {
  const pin = document.createElement('span');
  pin.className = 'pinned-indicator';
  pin.textContent = '📌';
  pin.title = '已置顶';
  meta.append(pin);
}
```

Change context-menu HTML to:

```html
<button class="context-menu-item" data-action="pin" type="button">置顶/取消置顶</button>
<button class="context-menu-item" data-action="copy" type="button">📋 复制内容</button>
<button class="context-menu-item danger" data-action="delete" type="button">🗑 删除</button>
```

When building the menu, find the selected record and set the pin label to `取消置顶` or `置顶`.

On pin action:

```js
const id = selectedIds.values().next().value;
const record = recordsById.get(id);
if (!record) return;
const result = await window.clipboardAPI.setRecordPinned(id, !Boolean(record.pinned));
if (!result.ok) {
  alert(result.error || '置顶失败');
  return;
}
await refreshList({ keepPage: true });
```

- [ ] **Step 4: Reload detail after external changes**

In `detail.js` change `showDetail(id, { force = false } = {})` so:

```js
if (!force && currentRecord?.id === id && document.getElementById('detail-content').style.display !== 'none') {
  return;
}
```

In `app.js` subscribe:

```js
window.clipboardAPI.onRecordsChanged(() => {
  void refreshStats();
  if (state.activeTab === 'records') {
    void refreshList({ keepPage: true }).then(() => {
      if (state.selectedRecordId) {
        void showDetail(state.selectedRecordId, { force: true });
      }
    });
  }
});
```

Import `showDetail` in `app.js`.

- [ ] **Step 5: Add CSS, run renderer test, and commit**

Add `.pinned-indicator { margin-left: auto; color: var(--accent); }` and `.record-item.is-pinned { box-shadow: inset 3px 0 0 var(--accent); }` to `main.css`.

Add `is-pinned` class in `createRecordElement()` when `record.pinned`.

Run `npm run check` and `npm run test:renderer`. Expected: PASS.

```powershell
git add src/renderer/index.html src/renderer/scripts/detail.js src/renderer/scripts/list.js src/renderer/scripts/app.js src/renderer/styles/main.css
git commit -m "feat: add pin controls to main window"
```

---

### Task 6: Add quick-search and recent records to the tray

**Files:**
- Modify: `src/main/tray.js`
- Modify: `src/main/index.js`
- Modify: `src/main/ipc-handlers.js`

**Interfaces:**
- `createTray({ isMonitoring, toggleMonitoring, showWindow, showQuickSearch, getRecentRecords, selectRecentRecord })`
- `getRecentRecords(5) -> Array<Record>`
- `selectRecentRecord(id) -> Promise<ActionResult>`

- [ ] **Step 1: Build the tray recent submenu**

In `tray.js` add a local preview helper:

```js
function trayPreview(record) {
  const icon = record.pinned ? '📌' : record.type === 'image' ? '🖼️' : record.type === 'file' ? '📎' : '📝';
  const text = record.type === 'text'
    ? (record.content || '').replace(/\s+/g, ' ').trim()
    : record.file_name || '';
  return `${icon} ${(text || '[空白内容]').substring(0, 36)}`;
}
```

Inside `buildMenu()`:

```js
const recent = getRecentRecords(5);
const recentSubmenu = recent.length > 0
  ? recent.map((record) => ({
    label: trayPreview(record),
    click: () => void selectRecentRecord(record.id),
  }))
  : [{ label: '暂无记录', enabled: false }];
```

Add before the monitoring item:

```js
{
  label: '快速搜索  Ctrl+Shift+Space',
  click: () => showQuickSearch(),
},
{
  label: '最近记录',
  submenu: recentSubmenu,
},
{ type: 'separator' },
```

- [ ] **Step 2: Wire production callbacks in main**

In `index.js`:

```js
async function selectRecentRecord(id) {
  const result = await recordActions.choose(id, { paste: true });
  if (result.warning && Notification.isSupported()) {
    new Notification({
      title: '剪贴簿',
      body: result.warning,
      silent: true,
    }).show();
  }
}
```

Pass to `createTray()`:

```js
showQuickSearch: () => quickSearch.show(),
getRecentRecords: (limit = 5) => dbModule.getRecords(db, { limit }),
selectRecentRecord,
```

- [ ] **Step 3: Refresh tray after every record mutation**

Ensure all IPC handlers that create, delete, restore, permanently delete, empty trash, or change pin call `onRecordsChanged()`.

In `handleNewRecord()` after `trimRecords()`, call `notifyRecordsChanged()`.

- [ ] **Step 4: Verify syntax and database tests, then commit**

Run:

```powershell
npm run check
npm test
```

Expected: PASS.

```powershell
git add src/main/tray.js src/main/index.js src/main/ipc-handlers.js
git commit -m "feat: add recent records and quick search to tray"
```

---

### Task 7: Document, version, and build the release

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `README.md`
- Create: `docs/releases/v1.3.0.md`
- Modify: `tests/renderer-smoke.js` if needed

**Interfaces:**
- Package version becomes `1.3.0`.
- Installer filename becomes `剪贴簿 Setup 1.3.0.exe`.

- [ ] **Step 1: Update README**

Add:

- Global shortcut `Ctrl+Shift+Space`
- Quick window controls
- Pin behavior and cleanup protection
- Tray recent-5 menu
- Windows automatic paste and cross-platform copy fallback

Update the shortcuts table with:

```markdown
| `Ctrl+Shift+Space` | 全局呼出快速搜索 |
```

- [ ] **Step 2: Update version and release notes**

Change `package.json` version to `1.3.0` and create `docs/releases/v1.3.0.md` containing:

- Quick search global shortcut
- Pin and unpin
- Tray recent records
- Automatic paste behavior
- Tests and upgrade notes

Run:

```powershell
npm install --ignore-scripts --package-lock-only --offline --no-audit
```

- [ ] **Step 3: Run the complete verification suite**

Run:

```powershell
npm run check
npm test
npm run test:renderer
npm run build
```

Expected:

- 18+ JavaScript files pass syntax checks
- Database and record-action tests pass
- Main and quick renderer smoke tests pass
- `dist/剪贴簿 Setup 1.3.0.exe` is created

- [ ] **Step 4: Commit the release**

```powershell
git add package.json package-lock.json README.md docs/releases/v1.3.0.md tests/renderer-smoke.js
git commit -m "release: clipbook 1.3.0 quick launcher"
```

Do not push or publish unless the user explicitly requests it.
