import { refreshStats } from './app.js';

let initialized = false;
let renderToken = 0;

export function initTrash() {
  if (initialized) return;
  initialized = true;

  document.getElementById('btn-empty-trash').addEventListener('click', async () => {
    const confirmed = confirm('确定要清空回收站吗？此操作不可撤销。');
    if (!confirmed) return;

    const result = await window.clipboardAPI.emptyTrash();
    if (!result.ok) {
      alert(result.error || '清空回收站失败');
      return;
    }
    await Promise.all([renderTrash(), refreshStats()]);
  });

  document.getElementById('trash-list').addEventListener('click', async (event) => {
    const restoreButton = event.target.closest('.btn-restore');
    const deleteButton = event.target.closest('.btn-delete-forever');
    if (!restoreButton && !deleteButton) return;

    const button = restoreButton || deleteButton;
    const id = button.dataset.id;
    button.disabled = true;

    if (restoreButton) {
      const result = await window.clipboardAPI.restoreFromTrash(id);
      if (!result.ok) {
        alert(result.error || '恢复失败');
        button.disabled = false;
        return;
      }
    } else {
      const confirmed = confirm('确定要永久删除这条记录吗？此操作不可撤销。');
      if (!confirmed) {
        button.disabled = false;
        return;
      }
      const result = await window.clipboardAPI.permanentDelete(id);
      if (!result.ok) {
        alert(result.error || '永久删除失败');
        button.disabled = false;
        return;
      }
    }

    await Promise.all([renderTrash(), refreshStats()]);
  });
}

export async function initTrashView() {
  await renderTrash();
}

function getTrashPreview(item) {
  if (item.type === 'text') {
    return (item.content || '').replace(/\s+/g, ' ').trim().substring(0, 160) || '[空白文本]';
  }
  return `[${item.type}] ${item.file_name || ''}`;
}

function createTrashItem(item) {
  const row = document.createElement('div');
  row.className = 'trash-item';

  const info = document.createElement('div');
  info.className = 'trash-info';

  const preview = document.createElement('div');
  preview.className = 'trash-preview';
  preview.textContent = getTrashPreview(item);

  const meta = document.createElement('div');
  meta.className = 'trash-meta';
  const type = document.createElement('span');
  type.textContent = `类型：${item.type}`;
  const created = document.createElement('span');
  created.textContent = `创建于：${new Date(item.original_created_at).toLocaleString()}`;
  const deleted = document.createElement('span');
  deleted.textContent = `删除于：${new Date(item.deleted_at).toLocaleString()}`;
  meta.append(type, created, deleted);

  const actions = document.createElement('div');
  actions.className = 'trash-actions';
  const restore = document.createElement('button');
  restore.className = 'btn btn-sm btn-restore';
  restore.type = 'button';
  restore.dataset.id = item.id;
  restore.textContent = '↩ 恢复';
  const remove = document.createElement('button');
  remove.className = 'btn btn-sm btn-danger btn-delete-forever';
  remove.type = 'button';
  remove.dataset.id = item.id;
  remove.textContent = '✕ 永久删除';
  actions.append(restore, remove);

  info.append(preview, meta);
  row.append(info, actions);
  return row;
}

async function renderTrash() {
  const token = ++renderToken;
  const container = document.getElementById('trash-list');
  container.setAttribute('aria-busy', 'true');

  try {
    const items = await window.clipboardAPI.getTrashRecords();
    if (token !== renderToken) return;

    container.replaceChildren();
    document.getElementById('btn-empty-trash').disabled = items.length === 0;

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'list-empty';
      empty.textContent = '回收站为空';
      container.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    items.forEach((item) => fragment.append(createTrashItem(item)));
    container.append(fragment);
  } finally {
    if (token === renderToken) container.setAttribute('aria-busy', 'false');
  }
}
