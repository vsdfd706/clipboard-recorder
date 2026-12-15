import { refreshStats, state } from './app.js';
import { flushPendingSave, resetDetail, showDetail } from './detail.js';
import { getFilters } from './search.js';

const PAGE_SIZE = 200;
const selectedIds = new Set();
const recordsById = new Map();
let currentPage = 0;
let hasNextPage = false;
let renderToken = 0;
let initialized = false;

export function initList() {
  if (initialized) return;
  initialized = true;

  const listEl = document.getElementById('record-list');
  listEl.addEventListener('click', (event) => {
    const item = event.target.closest('.record-item');
    if (!item) return;

    const id = item.dataset.id;
    if (event.ctrlKey || event.metaKey) {
      if (selectedIds.has(id)) selectedIds.delete(id);
      else selectedIds.add(id);
    } else {
      selectedIds.clear();
      selectedIds.add(id);
    }

    updateSelection();
    if (selectedIds.size === 1) {
      state.selectedRecordId = id;
      void showDetail(id);
    } else {
      state.selectedRecordId = null;
      resetDetail();
    }
  });

  listEl.addEventListener('contextmenu', (event) => {
    const item = event.target.closest('.record-item');
    if (!item) return;
    event.preventDefault();

    const id = item.dataset.id;
    if (!selectedIds.has(id)) {
      selectedIds.clear();
      selectedIds.add(id);
      updateSelection();
      state.selectedRecordId = id;
      void showDetail(id);
    }
    showContextMenu(event.clientX, event.clientY);
  });

  document.getElementById('page-prev').addEventListener('click', () => {
    if (currentPage === 0) return;
    currentPage -= 1;
    clearSelection();
    void refreshList();
  });

  document.getElementById('page-next').addEventListener('click', () => {
    if (!hasNextPage) return;
    currentPage += 1;
    clearSelection();
    void refreshList();
  });
}

function showContextMenu(x, y) {
  document.querySelector('.context-menu')?.remove();

  const selectedId = selectedIds.values().next().value;
  const selectedRecord = recordsById.get(selectedId);
  const pinLabel = selectedRecord?.pinned ? '📍 取消置顶' : '📌 置顶';
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.innerHTML = `
    <button class="context-menu-item" data-action="pin" type="button">${pinLabel}</button>
    <button class="context-menu-item" data-action="copy" type="button">📋 复制内容</button>
    <button class="context-menu-item danger" data-action="delete" type="button">🗑 删除</button>
  `;

  menu.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    closeContextMenu();

    if (action === 'copy') {
      const id = selectedIds.values().next().value;
      if (!id) return;
      await flushPendingSave();
      const result = await window.clipboardAPI.copyToClipboard(id);
      if (!result.ok) alert(result.error || '复制失败');
    }

    if (action === 'pin') {
      const id = selectedIds.values().next().value;
      const record = recordsById.get(id);
      if (!record) return;
      await flushPendingSave();
      const result = await window.clipboardAPI.setRecordPinned(
        id,
        !Boolean(record.pinned),
      );
      if (!result.ok) {
        alert(result.error || '置顶失败');
        return;
      }
      await refreshList({ keepPage: true });
    }

    if (action === 'delete') {
      await deleteSelectedRecords();
    }
  });

  document.body.appendChild(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;

  queueMicrotask(() => {
    document.addEventListener('click', onOutsideClick, { once: true });
    document.addEventListener('keydown', onEscape);
  });
}

function onOutsideClick(event) {
  if (!event.target.closest('.context-menu')) closeContextMenu();
}

function onEscape(event) {
  if (event.key === 'Escape') closeContextMenu();
}

function closeContextMenu() {
  document.querySelector('.context-menu')?.remove();
  document.removeEventListener('click', onOutsideClick);
  document.removeEventListener('keydown', onEscape);
}

function updateSelection() {
  document.querySelectorAll('.record-item').forEach((element) => {
    const selected = selectedIds.has(element.dataset.id);
    element.classList.toggle('active', selected);
    element.setAttribute('aria-selected', String(selected));
  });
}

function clearSelection() {
  selectedIds.clear();
  state.selectedRecordId = null;
  updateSelection();
  resetDetail();
}

function getPreview(record) {
  if (record.type === 'text') {
    const singleLine = (record.content || '').replace(/\s+/g, ' ').trim();
    return singleLine || '[空白文本]';
  }
  if (record.type === 'image') return `[图片] ${record.file_name || ''}`;
  if (record.type === 'file') return `[文件] ${record.file_name || ''}`;
  return '';
}

function getTypeIcon(type) {
  if (type === 'text') return '📝';
  if (type === 'image') return '🖼️';
  if (type === 'file') return '📎';
  return '📄';
}

function formatTime(isoString) {
  const date = new Date(isoString);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return isToday ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

function createRecordElement(record) {
  const item = document.createElement('div');
  item.className = [
    'record-item',
    selectedIds.has(record.id) ? 'active' : '',
    record.pinned ? 'is-pinned' : '',
  ].filter(Boolean).join(' ');
  item.dataset.id = record.id;
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(selectedIds.has(record.id)));
  item.tabIndex = 0;

  const preview = document.createElement('div');
  preview.className = 'item-preview';
  preview.textContent = getPreview(record).substring(0, 160);

  const meta = document.createElement('div');
  meta.className = 'item-meta';

  const icon = document.createElement('span');
  icon.className = 'type-icon';
  icon.textContent = getTypeIcon(record.type);

  const time = document.createElement('span');
  time.textContent = formatTime(record.created_at);

  meta.append(icon, time);
  if (record.note) {
    const note = document.createElement('span');
    note.textContent = '🗒️';
    note.title = '包含备注';
    meta.append(note);
  }
  if (record.pinned) {
    const pin = document.createElement('span');
    pin.className = 'pinned-indicator';
    pin.textContent = '📌';
    pin.title = '已置顶';
    meta.append(pin);
  }

  item.append(preview, meta);
  return item;
}

async function renderList() {
  const token = ++renderToken;
  const listEl = document.getElementById('record-list');
  listEl.setAttribute('aria-busy', 'true');

  try {
    const records = await window.clipboardAPI.getRecords({
      ...getFilters(),
      limit: PAGE_SIZE + 1,
      offset: currentPage * PAGE_SIZE,
    });
    if (token !== renderToken) return;

    hasNextPage = records.length > PAGE_SIZE;
    const visibleRecords = records.slice(0, PAGE_SIZE);
    recordsById.clear();
    visibleRecords.forEach((record) => recordsById.set(record.id, record));
    const visibleIds = new Set(visibleRecords.map((record) => record.id));
    for (const id of selectedIds) {
      if (!visibleIds.has(id)) selectedIds.delete(id);
    }

    listEl.replaceChildren();
    if (visibleRecords.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'list-empty';
      empty.textContent = currentPage === 0 ? '暂无记录' : '这一页没有记录';
      listEl.append(empty);
    } else {
      const fragment = document.createDocumentFragment();
      visibleRecords.forEach((record) => fragment.append(createRecordElement(record)));
      listEl.append(fragment);
    }

    updatePagination();
  } finally {
    if (token === renderToken) listEl.setAttribute('aria-busy', 'false');
  }
}

function updatePagination() {
  document.getElementById('page-prev').disabled = currentPage === 0;
  document.getElementById('page-next').disabled = !hasNextPage;
  document.getElementById('page-label').textContent = `第 ${currentPage + 1} 页`;
  document.getElementById('pagination').hidden = currentPage === 0 && !hasNextPage;
}

export async function refreshList({ resetPage = false, keepPage = false } = {}) {
  if (resetPage) {
    currentPage = 0;
    clearSelection();
  } else if (keepPage && currentPage !== 0) {
    return;
  }
  await renderList();
}

export function getSelectedIds() {
  return new Set(selectedIds);
}

export async function deleteSelectedRecords() {
  const ids = [...selectedIds];
  if (ids.length === 0) return 0;
  await flushPendingSave();

  let deleted = 0;
  const errors = [];
  for (const id of ids) {
    const result = await window.clipboardAPI.deleteRecord(id);
    if (result.ok) deleted += 1;
    else errors.push(result.error);
  }

  selectedIds.clear();
  state.selectedRecordId = null;
  resetDetail();
  await Promise.all([refreshList(), refreshStats()]);

  if (errors.length > 0) {
    alert(`有 ${errors.length} 条记录删除失败：${errors[0]}`);
  }
  return deleted;
}
