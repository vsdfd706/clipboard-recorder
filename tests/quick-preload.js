const { contextBridge } = require('electron');

const pinnedRecord = {
  id: '00000000-0000-4000-8000-000000000011',
  type: 'text',
  content: 'pinned clipboard item',
  file_path: null,
  file_name: null,
  note: '',
  pinned: 1,
  created_at: new Date().toISOString(),
};

const secondRecord = {
  id: '00000000-0000-4000-8000-000000000012',
  type: 'text',
  content: 'second clipboard item',
  file_path: null,
  file_name: null,
  note: '',
  pinned: 0,
  created_at: new Date().toISOString(),
};

const choices = [];
const shownListeners = [];
const changedListeners = [];
const completedListeners = [];

contextBridge.exposeInMainWorld('clipboardAPI', {
  getRecords: async ({ search = '' } = {}) => {
    const query = search.toLowerCase();
    return [pinnedRecord, secondRecord]
      .filter((record) => record.content.toLowerCase().includes(query));
  },
  getSettings: async () => ({ theme: 'dark' }),
  chooseQuickRecord: async (id, options) => {
    choices.push({ id, paste: options?.paste !== false });
    return { ok: true, copied: true, pasted: options?.paste !== false };
  },
  hideQuickWindow: async () => ({ ok: true }),
  onQuickShown: (callback) => {
    shownListeners.push(callback);
    return () => {};
  },
  onRecordsChanged: (callback) => {
    changedListeners.push(callback);
    return () => {};
  },
  onQuickActionCompleted: (callback) => {
    completedListeners.push(callback);
    return () => {};
  },
});

contextBridge.exposeInMainWorld('__quickTest', {
  getChoices: () => choices,
  triggerShown: () => shownListeners.forEach((callback) => callback()),
});
