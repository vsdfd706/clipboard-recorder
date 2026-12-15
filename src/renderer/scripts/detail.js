import { refreshStats, state } from './app.js';
import { refreshList } from './list.js';

let autoSaveTimer = null;
let currentRecord = null;
let pendingSnapshot = null;
let saveChain = Promise.resolve();
let showToken = 0;
let statusTimer = null;

export function initDetail() {
  const textEditor = document.getElementById('detail-text-editor');
  const noteEditor = document.getElementById('detail-note-editor');
  const pinButton = document.getElementById('btn-pin-record');

  const scheduleSave = () => {
    if (!currentRecord) return;
    setSaveStatus('未保存...', 'pending');
    pendingSnapshot = {
      id: currentRecord.id,
      content: currentRecord.type === 'text' ? textEditor.value : undefined,
      note: noteEditor.value,
    };
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => void flushPendingSave(), 1000);
  };

  textEditor.addEventListener('input', scheduleSave);
  noteEditor.addEventListener('input', scheduleSave);
  textEditor.addEventListener('blur', () => void flushPendingSave());
  noteEditor.addEventListener('blur', () => void flushPendingSave());

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void flushPendingSave();
    }
  });

  document.getElementById('btn-delete-record').addEventListener('click', async () => {
    if (!currentRecord) return;
    const id = currentRecord.id;
    const result = await window.clipboardAPI.deleteRecord(id);
    if (!result.ok) {
      alert(result.error || '删除失败');
      return;
    }

    currentRecord = null;
    pendingSnapshot = null;
    clearTimeout(autoSaveTimer);
    resetDetail();
    state.selectedRecordId = null;
    await Promise.all([refreshList(), refreshStats()]);
  });

  document.getElementById('btn-copy-to-clipboard').addEventListener('click', async () => {
    if (!currentRecord) return;
    const id = currentRecord.id;
    await flushPendingSave();
    const result = await window.clipboardAPI.copyToClipboard(id);
    if (!result.ok) {
      setSaveStatus(result.error || '复制失败', 'error');
      return;
    }
    setSaveStatus('已复制', 'success', 1500);
  });

  pinButton.addEventListener('click', async () => {
    if (!currentRecord) return;
    await flushPendingSave();
    const nextPinned = !Boolean(currentRecord.pinned);
    const result = await window.clipboardAPI.setRecordPinned(
      currentRecord.id,
      nextPinned,
    );
    if (!result.ok) {
      setSaveStatus(result.error || '置顶操作失败', 'error');
      return;
    }
    currentRecord.pinned = nextPinned ? 1 : 0;
    updatePinButton(currentRecord.pinned);
    setSaveStatus(nextPinned ? '已置顶' : '已取消置顶', 'success', 1500);
  });

  window.addEventListener('beforeunload', () => {
    void flushPendingSave();
  });
}

export async function showDetail(id, { force = false } = {}) {
  if (
    !force &&
    currentRecord?.id === id &&
    document.getElementById('detail-content').style.display !== 'none'
  ) {
    return;
  }

  const token = ++showToken;
  await flushPendingSave();
  if (token !== showToken) return;

  const record = await window.clipboardAPI.getRecord(id);
  if (!record || token !== showToken) return;

  currentRecord = record;
  pendingSnapshot = null;
  document.getElementById('detail-content').style.display = 'flex';
  document.getElementById('detail-placeholder').style.display = 'none';

  const typeBadge = document.getElementById('detail-type-badge');
  typeBadge.textContent = {
    text: '文本',
    image: '图片',
    file: '文件',
  }[record.type] || record.type;
  typeBadge.className = `type-badge type-${record.type}`;

  document.getElementById('detail-time').textContent =
    new Date(record.created_at).toLocaleString();

  const textEditor = document.getElementById('detail-text-editor');
  const noteEditor = document.getElementById('detail-note-editor');
  const imagePreview = document.getElementById('detail-image-preview');
  const image = document.getElementById('detail-image');
  const fileInfo = document.getElementById('detail-file-info');
  const noteGroup = document.getElementById('detail-note-group');
  const copyButton = document.getElementById('btn-copy-to-clipboard');

  textEditor.style.display = 'none';
  imagePreview.style.display = 'none';
  fileInfo.style.display = 'none';
  noteGroup.style.display = 'block';
  copyButton.disabled = false;
  copyButton.textContent = '📋 复制到剪贴板';
  copyButton.title = '';
  updatePinButton(record.pinned);

  if (record.type === 'text') {
    textEditor.style.display = 'block';
    textEditor.value = record.content || '';
  } else if (record.type === 'image') {
    imagePreview.style.display = 'block';
    image.src = record.image_url || '';
    image.alt = record.file_name ? `图片 ${record.file_name}` : '剪贴板图片';
  } else if (record.type === 'file') {
    fileInfo.style.display = 'block';
    document.getElementById('detail-file-name').textContent = record.file_name || '未知文件';
    document.getElementById('detail-file-path').textContent = record.file_path || '';
    copyButton.disabled = true;
    copyButton.textContent = '文件路径已记录';
    copyButton.title = '当前版本暂不支持直接恢复文件列表';
  }

  noteEditor.value = record.note || '';
  setSaveStatus('', '');
}

function updatePinButton(pinned) {
  const pinButton = document.getElementById('btn-pin-record');
  pinButton.textContent = pinned ? '📍 取消置顶' : '📌 置顶';
  pinButton.dataset.pinned = String(Boolean(pinned));
  pinButton.title = pinned ? '取消置顶' : '置顶这条记录';
}

export function resetDetail() {
  showToken += 1;
  clearTimeout(autoSaveTimer);
  void flushPendingSave();
  currentRecord = null;
  pendingSnapshot = null;

  const content = document.getElementById('detail-content');
  const placeholder = document.getElementById('detail-placeholder');
  if (content) content.style.display = 'none';
  if (placeholder) placeholder.style.display = 'flex';
}

export async function flushPendingSave() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  if (!pendingSnapshot) return saveChain;

  const snapshot = pendingSnapshot;
  pendingSnapshot = null;
  saveChain = saveChain
    .catch(() => undefined)
    .then(() => persistSnapshot(snapshot));
  return saveChain;
}

async function persistSnapshot(snapshot) {
  try {
    const data = {};
    if (snapshot.content !== undefined) data.content = snapshot.content;
    if (snapshot.note !== undefined) data.note = snapshot.note;
    const result = await window.clipboardAPI.updateRecord(snapshot.id, data);
    if (!result.changed) throw new Error('记录已不存在');

    if (currentRecord?.id === snapshot.id) {
      if (data.content !== undefined) currentRecord.content = data.content;
      if (data.note !== undefined) currentRecord.note = data.note;
      setSaveStatus('✓ 已保存', 'success', 1800);
    }
    await refreshList({ keepPage: true });
  } catch (error) {
    if (currentRecord?.id === snapshot.id) {
      setSaveStatus(error.message || '保存失败', 'error');
    }
  }
}

function setSaveStatus(text, type, clearAfter = 0) {
  clearTimeout(statusTimer);
  const status = document.getElementById('detail-save-status');
  status.textContent = text;
  status.className = `save-status${type ? ` status-${type}` : ''}`;
  if (clearAfter > 0) {
    statusTimer = setTimeout(() => {
      status.textContent = '';
      status.className = 'save-status';
    }, clearAfter);
  }
}
