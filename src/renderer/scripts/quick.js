const input = document.getElementById('quick-input');
const resultsEl = document.getElementById('quick-results');
const statusEl = document.getElementById('quick-status');
const toastEl = document.getElementById('quick-toast');

let records = [];
let selectedIndex = 0;
let requestId = 0;
let searchTimer = null;
let toastTimer = null;

const TYPE_ICON = { text: '📝', image: '🖼️', file: '📎' };

function preview(record) {
  if (record.type === 'text') {
    return (record.content || '').replace(/\s+/g, ' ').trim() || '[空白文本]';
  }
  return `[${record.type === 'image' ? '图片' : '文件'}] ${record.file_name || ''}`;
}

function formatTime(isoString) {
  const date = new Date(isoString);
  const now = new Date();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === now.toDateString()
    ? time
    : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

function updateSelection() {
  resultsEl.querySelectorAll('.quick-item').forEach((row, index) => {
    const active = index === selectedIndex;
    row.classList.toggle('active', active);
    row.setAttribute('aria-selected', String(active));
  });
}

function render() {
  resultsEl.replaceChildren();
  if (records.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'quick-empty';
    empty.textContent = '没有找到匹配的剪贴板记录';
    resultsEl.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  records.forEach((record, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `quick-item${index === selectedIndex ? ' active' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(index === selectedIndex));

    const icon = document.createElement('span');
    icon.className = 'quick-type';
    icon.textContent = record.pinned ? '📌' : TYPE_ICON[record.type] || '📄';

    const text = document.createElement('span');
    text.className = 'quick-preview';
    text.textContent = preview(record).substring(0, 180);

    const time = document.createElement('span');
    time.className = 'quick-time';
    time.textContent = formatTime(record.created_at);

    row.append(icon, text, time);
    row.addEventListener('mouseenter', () => {
      selectedIndex = index;
      updateSelection();
    });
    row.addEventListener('click', () => void choose(index, false));
    fragment.append(row);
  });
  resultsEl.append(fragment);
  updateSelection();
}

async function search() {
  const token = ++requestId;
  const rows = await window.clipboardAPI.getRecords({
    search: input.value.trim(),
    type: 'all',
    timeRange: 'all',
    limit: 50,
  });
  if (token !== requestId) return;

  records = rows;
  selectedIndex = 0;
  statusEl.textContent = records.length === 0
    ? '没有找到记录'
    : `找到 ${records.length} 条记录`;
  render();
}

async function choose(index = selectedIndex, copyOnly = false) {
  const record = records[index];
  if (!record) return;
  const result = await window.clipboardAPI.chooseQuickRecord(record.id, {
    paste: !copyOnly,
  });
  if (!result.ok) {
    showToast(result.error || '操作失败');
    return;
  }
  if (copyOnly) await window.clipboardAPI.hideQuickWindow();
}

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
}

async function applyTheme() {
  const settings = await window.clipboardAPI.getSettings();
  document.documentElement.setAttribute(
    'data-theme',
    settings.theme === 'dark' ? 'dark' : '',
  );
}

function reset() {
  input.value = '';
  selectedIndex = 0;
  input.focus();
  void applyTheme();
  void search();
}

input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void search(), 80);
});

input.addEventListener('keydown', (event) => {
  if (event.isComposing) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectedIndex = Math.min(selectedIndex + 1, records.length - 1);
    updateSelection();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectedIndex = Math.max(selectedIndex - 1, 0);
    updateSelection();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    void choose(selectedIndex, event.shiftKey);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    void window.clipboardAPI.hideQuickWindow();
  }
});

window.clipboardAPI.onQuickShown(reset);
window.clipboardAPI.onRecordsChanged(() => void search());
window.clipboardAPI.onQuickActionCompleted((result) => {
  if (!result.ok) showToast(result.error || '操作失败');
  else if (result.warning) showToast(result.warning);
});
void applyTheme();
void search();
