const { ipcMain } = require('electron');
const { pathToFileURL } = require('url');
const dbModule = require('./database');

const SETTING_VALIDATORS = {
  launchOnStartup: (value) => Boolean(value),
  minimizeToTray: (value) => Boolean(value),
  monitoringEnabled: (value) => Boolean(value),
  notifyNewRecord: (value) => Boolean(value),
  maxRecords: (value) => Math.max(0, Math.min(1_000_000, Math.floor(Number(value) || 0))),
  theme: (value) => (value === 'dark' ? 'dark' : 'light'),
};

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

function registerIpcHandlers({
  db,
  monitor,
  settings,
  getWin,
  saveSettings,
  applySetting,
  recordActions,
  quickSearch,
  onRecordsChanged,
  showPasteFallback,
}) {
  ipcMain.handle('records:list', (_event, filters = {}) => {
    const safeFilters = filters || {};
    return dbModule.getRecords(db, {
      ...safeFilters,
      limit: Math.min(500, Math.max(1, Number(safeFilters.limit) || 200)),
      offset: Math.min(10_000_000, Math.max(0, Number(safeFilters.offset) || 0)),
    });
  });

  ipcMain.handle('records:get', (_event, id) => {
    validateRecordId(id);
    const record = dbModule.getRecordById(db, id);
    if (!record) return null;
    if (record.type === 'image' && record.file_path) {
      return { ...record, image_url: pathToFileURL(record.file_path).href };
    }
    return record;
  });

  ipcMain.handle('records:update', (_event, id, data = {}) => {
    validateRecordId(id);
    const update = {};
    if (typeof data.content === 'string') update.content = data.content;
    if (typeof data.note === 'string') update.note = data.note;
    return dbModule.updateRecord(db, id, update);
  });

  ipcMain.handle('records:set-pinned', (_event, id, pinned) => {
    try {
      validateRecordId(id);
      if (typeof pinned !== 'boolean') {
        return { ok: false, error: '无效的置顶状态' };
      }
      const result = dbModule.setRecordPinned(db, id, pinned);
      if (!result.changed) return { ok: false, error: '记录未找到' };
      onRecordsChanged();
      return { ok: true, pinned };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('records:delete', (_event, id) => {
    try {
      validateRecordId(id);
      dbModule.moveToTrash(db, id);
      onRecordsChanged();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('records:copy-to-clipboard', async (_event, id) => {
    try {
      validateRecordId(id);
      return await recordActions.copy(id);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:list', () => dbModule.getTrashRecords(db));

  ipcMain.handle('trash:restore', (_event, id) => {
    try {
      validateRecordId(id);
      dbModule.restoreFromTrash(db, id);
      onRecordsChanged();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:delete-permanent', (_event, id) => {
    try {
      validateRecordId(id);
      const result = dbModule.permanentDelete(db, id);
      onRecordsChanged();
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:empty', () => {
    try {
      const result = dbModule.emptyTrash(db);
      onRecordsChanged();
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('settings:get', () => {
    const result = { ...settings };
    delete result._dataDir;
    return result;
  });

  ipcMain.handle('settings:set', (_event, key, value) => {
    const validator = SETTING_VALIDATORS[key];
    if (!validator) return { ok: false, error: '未知设置项' };

    const normalized = validator(value);
    settings[key] = normalized;
    applySetting(key, normalized);
    saveSettings();
    return { ok: true, value: normalized };
  });

  ipcMain.handle('monitor:toggle', () => {
    applySetting('monitoringEnabled', !monitor.isRunning());
    saveSettings();
    return monitor.isRunning();
  });

  ipcMain.handle('monitor:status', () => monitor.isRunning());

  ipcMain.handle('quick:hide', () => {
    quickSearch.hide();
    return { ok: true };
  });

  ipcMain.handle('quick:choose', async (_event, id, options = {}) => {
    try {
      validateRecordId(id);
      const paste = validateBoolean(options?.paste, true);
      const result = await recordActions.choose(id, {
        paste,
        onCopied: paste ? () => quickSearch.hide() : undefined,
      });

      for (const target of [getWin(), quickSearch.getWindow()]) {
        if (target && !target.isDestroyed() && !target.webContents.isDestroyed()) {
          target.webContents.send('quick:action-completed', result);
        }
      }
      if (paste && !result.pasted && result.warning) {
        showPasteFallback?.(result.warning);
      }
      return result;
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('stats:get', () => dbModule.getStats(db));

  ipcMain.handle('window:hide', () => {
    const win = getWin();
    if (win && !win.isDestroyed()) win.hide();
    return { ok: true };
  });
}

module.exports = {
  registerIpcHandlers,
  SETTING_VALIDATORS,
  validateRecordId,
  validateBoolean,
};
