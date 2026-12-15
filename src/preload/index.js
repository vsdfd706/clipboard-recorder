const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clipboardAPI', {
  // Records
  getRecords: (filters) => ipcRenderer.invoke('records:list', filters),
  getRecord: (id) => ipcRenderer.invoke('records:get', id),
  updateRecord: (id, data) => ipcRenderer.invoke('records:update', id, data),
  deleteRecord: (id) => ipcRenderer.invoke('records:delete', id),
  copyToClipboard: (id) => ipcRenderer.invoke('records:copy-to-clipboard', id),
  setRecordPinned: (id, pinned) =>
    ipcRenderer.invoke('records:set-pinned', id, pinned),

  // Quick launcher
  chooseQuickRecord: (id, options = {}) =>
    ipcRenderer.invoke('quick:choose', id, {
      paste: options.paste !== false,
    }),
  hideQuickWindow: () => ipcRenderer.invoke('quick:hide'),

  // Trash
  getTrashRecords: () => ipcRenderer.invoke('trash:list'),
  restoreFromTrash: (id) => ipcRenderer.invoke('trash:restore', id),
  permanentDelete: (id) => ipcRenderer.invoke('trash:delete-permanent', id),
  emptyTrash: () => ipcRenderer.invoke('trash:empty'),

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),

  // Monitor
  toggleMonitor: () => ipcRenderer.invoke('monitor:toggle'),
  getMonitorStatus: () => ipcRenderer.invoke('monitor:status'),

  // Stats
  getStats: () => ipcRenderer.invoke('stats:get'),

  // Window control
  hideWindow: () => ipcRenderer.invoke('window:hide'),

  // Events (main → renderer)
  onNewRecord: (callback) => {
    const listener = (_event, record) => callback(record);
    ipcRenderer.on('clipboard:new-record', listener);
    return () => ipcRenderer.removeListener('clipboard:new-record', listener);
  },
  onMonitorStatusChanged: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('monitor:status-changed', listener);
    return () => ipcRenderer.removeListener('monitor:status-changed', listener);
  },
  onStatsUpdated: (callback) => {
    const listener = (_event, stats) => callback(stats);
    ipcRenderer.on('stats:updated', listener);
    return () => ipcRenderer.removeListener('stats:updated', listener);
  },
  onQuickShown: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('quick:shown', listener);
    return () => ipcRenderer.removeListener('quick:shown', listener);
  },
  onQuickActionCompleted: (callback) => {
    const listener = (_event, result) => callback(result);
    ipcRenderer.on('quick:action-completed', listener);
    return () => ipcRenderer.removeListener('quick:action-completed', listener);
  },
  onRecordsChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('records:changed', listener);
    return () => ipcRenderer.removeListener('records:changed', listener);
  },
});
