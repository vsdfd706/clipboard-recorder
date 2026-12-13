const { clipboard, ipcMain, nativeImage } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const dbModule = require('./database');

const SETTING_VALIDATORS = {
  launchOnStartup: (value) => Boolean(value),
  minimizeToTray: (value) => Boolean(value),
  monitoringEnabled: (value) => Boolean(value),
  notifyNewRecord: (value) => Boolean(value),
  maxRecords: (value) => Math.max(0, Math.min(1_000_000, Math.floor(Number(value) || 0))),
  theme: (value) => (value === 'dark' ? 'dark' : 'light'),
};

function assertRecordId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
    throw new Error('无效的记录 ID');
  }
}

function registerIpcHandlers({
  db,
  monitor,
  settings,
  getWin,
  saveSettings,
  applySetting,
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
    assertRecordId(id);
    const record = dbModule.getRecordById(db, id);
    if (!record) return null;
    if (record.type === 'image' && record.file_path) {
      return { ...record, image_url: pathToFileURL(record.file_path).href };
    }
    return record;
  });

  ipcMain.handle('records:update', (_event, id, data = {}) => {
    assertRecordId(id);
    const update = {};
    if (typeof data.content === 'string') update.content = data.content;
    if (typeof data.note === 'string') update.note = data.note;
    return dbModule.updateRecord(db, id, update);
  });

  ipcMain.handle('records:delete', (_event, id) => {
    try {
      assertRecordId(id);
      dbModule.moveToTrash(db, id);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('records:copy-to-clipboard', (_event, id) => {
    try {
      assertRecordId(id);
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
        return { ok: false, error: '文件记录仅保存路径，暂不支持直接恢复文件列表' };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:list', () => dbModule.getTrashRecords(db));

  ipcMain.handle('trash:restore', (_event, id) => {
    try {
      assertRecordId(id);
      dbModule.restoreFromTrash(db, id);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:delete-permanent', (_event, id) => {
    try {
      assertRecordId(id);
      return { ok: true, ...dbModule.permanentDelete(db, id) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('trash:empty', () => {
    try {
      return { ok: true, ...dbModule.emptyTrash(db) };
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

  ipcMain.handle('stats:get', () => dbModule.getStats(db));

  ipcMain.handle('window:hide', () => {
    const win = getWin();
    if (win && !win.isDestroyed()) win.hide();
    return { ok: true };
  });
}

module.exports = { registerIpcHandlers, SETTING_VALIDATORS };
