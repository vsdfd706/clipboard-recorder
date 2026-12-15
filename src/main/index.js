const { app, BrowserWindow, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const dbModule = require('./database');
const { migrateLegacyData } = require('./data-dir');
const { ClipboardMonitor } = require('./clipboard');
const { createRecordActions } = require('./record-actions');
const { createQuickSearchController } = require('./quick-search');
const { registerIpcHandlers } = require('./ipc-handlers');
const { createTray } = require('./tray');

let win = null;
let trayController = null;
let monitor = null;
let db = null;
let settings = {};
let bootstrapped = false;
let quickSearch = null;
let recordActions = null;

const APP_NAME = '剪贴簿';
const DATA_DIR = path.join(app.getPath('appData'), 'clipbook');
const LEGACY_DATA_DIR = path.join(app.getPath('appData'), 'clipboard-recorder');
const ICON_PATH = path.join(__dirname, '..', '..', 'assets', 'icon.png');
const QUICK_SHORTCUT = 'CommandOrControl+Shift+Space';

function clampMaxRecords(value) {
  return Math.max(0, Math.min(1_000_000, Math.floor(Number(value) || 0)));
}

function loadSettings() {
  const settingsPath = path.join(DATA_DIR, 'settings.json');
  const defaults = {
    launchOnStartup: false,
    minimizeToTray: true,
    monitoringEnabled: true,
    notifyNewRecord: false,
    maxRecords: 1000,
    theme: 'light',
    _dataDir: DATA_DIR,
  };

  try {
    if (fs.existsSync(settingsPath)) {
      const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      return {
        ...defaults,
        ...saved,
        launchOnStartup: Boolean(saved.launchOnStartup),
        minimizeToTray: saved.minimizeToTray !== false,
        monitoringEnabled: saved.monitoringEnabled !== false,
        notifyNewRecord: Boolean(saved.notifyNewRecord),
        maxRecords: clampMaxRecords(saved.maxRecords ?? defaults.maxRecords),
        theme: saved.theme === 'dark' ? 'dark' : 'light',
        _dataDir: DATA_DIR,
      };
    }
  } catch (error) {
    console.warn('无法读取设置，已使用默认值:', error.message);
  }
  return defaults;
}

function saveSettings() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const toSave = { ...settings };
  delete toSave._dataDir;
  fs.writeFileSync(
    path.join(DATA_DIR, 'settings.json'),
    JSON.stringify(toSave, null, 2),
    'utf8',
  );
}

function sendToRenderer(channel, payload) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

function refreshTray() {
  if (trayController) trayController.refreshMenu();
}

function notifyRecordsChanged() {
  sendToRenderer('records:changed');
  quickSearch?.refresh();
  refreshTray();
}

function showPasteFallback(message) {
  if (Notification.isSupported()) {
    new Notification({
      title: APP_NAME,
      body: message,
      silent: true,
    }).show();
  }
}

async function selectRecentRecord(id) {
  const result = await recordActions.choose(id, { paste: true });
  if (result.warning) showPasteFallback(result.warning);
}

function applySetting(key, value) {
  settings[key] = value;

  if (key === 'monitoringEnabled') {
    if (value) monitor.start();
    else monitor.stop();
    sendToRenderer('monitor:status-changed', monitor.isRunning());
    refreshTray();
  }

  if (key === 'maxRecords') {
    dbModule.trimRecords(db, value);
    sendToRenderer('stats:updated', dbModule.getStats(db));
    notifyRecordsChanged();
  }

  if (key === 'launchOnStartup' && app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: Boolean(value),
      path: process.execPath,
    });
  }

  if (key === 'theme' && win && !win.isDestroyed()) {
    win.setBackgroundColor(value === 'dark' ? '#1c1c1e' : '#f5f5f7');
  }
}

function toggleMonitoring() {
  applySetting('monitoringEnabled', !monitor.isRunning());
  saveSettings();
  return monitor.isRunning();
}

function showWindow() {
  if (!bootstrapped) return;
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  if (win && !win.isDestroyed()) {
    showWindow();
    return;
  }

  win = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 640,
    minHeight: 460,
    show: false,
    title: APP_NAME,
    icon: ICON_PATH,
    backgroundColor: settings.theme === 'dark' ? '#1c1c1e' : '#f5f5f7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    win.show();
    win.focus();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.webContents.on('did-finish-load', () => {
    sendToRenderer('monitor:status-changed', monitor.isRunning());
    sendToRenderer('stats:updated', dbModule.getStats(db));
  });

  win.on('close', (event) => {
    if (!app.isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    win = null;
  });
}

async function handleNewRecord(record) {
  dbModule.addRecord(db, record);
  dbModule.trimRecords(db, settings.maxRecords);

  sendToRenderer('clipboard:new-record', record);
  sendToRenderer('stats:updated', dbModule.getStats(db));
  notifyRecordsChanged();

  if (settings.notifyNewRecord && Notification.isSupported()) {
    new Notification({
      title: '剪贴簿 · 已记录',
      body: '新内容已安全保存到本机。',
      silent: true,
    }).show();
  }
}

async function bootstrap() {
  app.setName(APP_NAME);
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.vsdfd706.clipbook');
  }

  const migration = migrateLegacyData(LEGACY_DATA_DIR, DATA_DIR);
  if (migration.moveError) {
    console.warn('旧数据目录无法直接移动，已复制并保留原目录:', migration.moveError);
  }
  settings = loadSettings();
  saveSettings();

  const database = dbModule.initDatabase(DATA_DIR);
  db = database.db;

  monitor = new ClipboardMonitor(
    db,
    database.imagesDir,
    database.filesDir,
    handleNewRecord,
  );

  if (settings.monitoringEnabled) monitor.start();
  dbModule.trimRecords(db, settings.maxRecords);

  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: settings.launchOnStartup,
      path: process.execPath,
    });
  }

  recordActions = createRecordActions({ db });
  quickSearch = createQuickSearchController({
    preloadPath: path.join(__dirname, '..', 'preload', 'index.js'),
    htmlPath: path.join(__dirname, '..', 'renderer', 'quick.html'),
    iconPath: ICON_PATH,
    accelerator: QUICK_SHORTCUT,
  });
  if (!quickSearch.register()) {
    console.warn(`快速搜索快捷键注册失败: ${QUICK_SHORTCUT}`);
  }

  registerIpcHandlers({
    db,
    monitor,
    settings,
    getWin: () => win,
    saveSettings,
    applySetting,
    recordActions,
    quickSearch,
    onRecordsChanged: notifyRecordsChanged,
    showPasteFallback,
  });

  createWindow();
  bootstrapped = true;

  trayController = createTray({
    isMonitoring: () => monitor.isRunning(),
    toggleMonitoring,
    showWindow,
    showQuickSearch: () => quickSearch.show(),
    getRecentRecords: (limit = 5) => dbModule.getRecords(db, { limit }),
    selectRecentRecord,
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady()
    .then(bootstrap)
    .catch((error) => {
      console.error('应用启动失败:', error);
      app.quit();
    });

  app.on('activate', showWindow);

  app.on('window-all-closed', () => {
    // Keep running in the tray. The tray or a second launch can recreate the
    // window when needed.
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    if (quickSearch) quickSearch.unregister();
    if (monitor) monitor.stop();
    if (db) {
      db.close();
      db = null;
    }
  });
}
