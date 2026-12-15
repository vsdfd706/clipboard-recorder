const { contextBridge } = require('electron');

const record = {
  id: '00000000-0000-4000-8000-000000000001',
  type: 'text',
  content: 'renderer smoke test',
  file_path: null,
  file_name: null,
  note: '',
  pinned: 0,
  created_at: new Date().toISOString(),
};

const settings = {
  launchOnStartup: false,
  minimizeToTray: true,
  monitoringEnabled: true,
  notifyNewRecord: false,
  maxRecords: 1000,
  theme: 'dark',
};

contextBridge.exposeInMainWorld('clipboardAPI', {
  getRecords: async () => [record],
  getRecord: async () => record,
  updateRecord: async () => ({ changed: true }),
  deleteRecord: async () => ({ ok: true }),
  copyToClipboard: async () => ({ ok: true }),
  setRecordPinned: async (_id, pinned) => {
    record.pinned = pinned ? 1 : 0;
    return { ok: true, pinned };
  },
  getTrashRecords: async () => [],
  restoreFromTrash: async () => ({ ok: true }),
  permanentDelete: async () => ({ ok: true }),
  emptyTrash: async () => ({ ok: true }),
  getSettings: async () => ({ ...settings }),
  setSetting: async () => ({ ok: true }),
  toggleMonitor: async () => true,
  getMonitorStatus: async () => true,
  getStats: async () => ({ records: 1, trash: 0 }),
  hideWindow: async () => ({ ok: true }),
  onNewRecord: () => () => {},
  onMonitorStatusChanged: () => () => {},
  onStatsUpdated: () => () => {},
  onRecordsChanged: () => () => {},
});
