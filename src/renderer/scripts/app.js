import { initDetail, resetDetail, showDetail } from './detail.js';
import { initKeys } from './keys.js';
import { initList, refreshList } from './list.js';
import { initSearch } from './search.js';
import { initSettings, loadSettings } from './settings.js';
import { initTrash, initTrashView } from './trash.js';

export const state = {
  activeTab: 'records',
  selectedRecordId: null,
  monitorRunning: true,
};

export function switchTab(tabName) {
  if (!['records', 'trash', 'settings'].includes(tabName)) return;
  state.activeTab = tabName;

  document.querySelectorAll('.tab').forEach((tab) => {
    const active = tab.dataset.tab === tabName;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  document.getElementById('view-records-detail').classList.toggle('active', tabName === 'records');
  document.getElementById('view-trash').classList.toggle('active', tabName === 'trash');
  document.getElementById('view-settings').classList.toggle('active', tabName === 'settings');

  const leftPanel = document.getElementById('left-panel');
  const resizer = document.getElementById('panel-resizer');
  leftPanel.hidden = tabName !== 'records';
  resizer.hidden = tabName !== 'records';

  if (tabName === 'trash') void initTrashView();
  if (tabName === 'settings') void loadSettings();

  if (tabName !== 'records') {
    state.selectedRecordId = null;
    resetDetail();
  }
}

export async function refreshStats(stats) {
  const nextStats = stats || await window.clipboardAPI.getStats();
  document.getElementById('badge-records').textContent = String(nextStats.records);
  document.getElementById('badge-trash').textContent = String(nextStats.trash);
}

function updateMonitorBadge(isRunning) {
  state.monitorRunning = Boolean(isRunning);
  const badge = document.getElementById('monitor-badge');
  badge.textContent = isRunning ? '● 监控中' : '○ 已暂停';
  badge.className = `badge ${isRunning ? 'badge-active' : 'badge-paused'}`;
  badge.title = isRunning ? '正在监听剪贴板' : '剪贴板监控已暂停';
}

async function init() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  initList();
  initDetail();
  initSearch();
  initTrash();
  initSettings();
  initKeys();
  initPanelResizer();

  const [monitorRunning] = await Promise.all([
    window.clipboardAPI.getMonitorStatus(),
    loadSettings(),
    refreshStats(),
  ]);
  updateMonitorBadge(monitorRunning);

  window.clipboardAPI.onMonitorStatusChanged(updateMonitorBadge);
  window.clipboardAPI.onStatsUpdated((stats) => {
    void refreshStats(stats);
  });
  window.clipboardAPI.onRecordsChanged(() => {
    void refreshStats();
    if (state.activeTab !== 'records') return;
    void refreshList({ keepPage: true }).then(() => {
      if (state.selectedRecordId) {
        void showDetail(state.selectedRecordId, { force: true });
      }
    });
  });

  await refreshList({ resetPage: true });
}

function initPanelResizer() {
  const resizer = document.getElementById('panel-resizer');
  const leftPanel = document.getElementById('left-panel');
  if (!resizer || !leftPanel) return;

  let startX = 0;
  let startWidth = 0;

  const onMouseMove = (event) => {
    const delta = event.clientX - startX;
    const maxWidth = Math.max(220, window.innerWidth * 0.55);
    const newWidth = Math.max(200, Math.min(startWidth + delta, maxWidth));
    leftPanel.style.width = `${newWidth}px`;
  };

  const onMouseUp = () => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
    document.body.classList.remove('is-resizing');
  };

  resizer.addEventListener('mousedown', (event) => {
    event.preventDefault();
    startX = event.clientX;
    startWidth = leftPanel.offsetWidth;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    document.body.classList.add('is-resizing');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  void init().catch((error) => {
    console.error('界面初始化失败:', error);
    const placeholder = document.getElementById('detail-placeholder');
    if (placeholder) placeholder.textContent = '应用初始化失败，请重新启动。';
  });
});
