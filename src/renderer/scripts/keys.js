import { refreshStats, state, switchTab } from './app.js';
import { deleteSelectedRecords } from './list.js';
import { initTrashView } from './trash.js';

export function initKeys() {
  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();

    if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (isEditingInput(event.target) || state.activeTab !== 'records') return;
      event.preventDefault();
      void deleteSelectedRecords();
    }

    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'Delete') {
      if (isEditingInput(event.target) || state.activeTab !== 'trash') return;
      event.preventDefault();
      const confirmed = confirm('确定要永久删除回收站中的所有内容吗？此操作不可撤销。');
      if (!confirmed) return;
      void window.clipboardAPI.emptyTrash().then(async (result) => {
        if (!result.ok) {
          alert(result.error || '清空回收站失败');
          return;
        }
        await Promise.all([initTrashView(), refreshStats()]);
      });
    }

    if ((event.ctrlKey || event.metaKey) && key === 'n') {
      event.preventDefault();
      switchTab('records');
    }

    if ((event.ctrlKey || event.metaKey) && key === 'h') {
      event.preventDefault();
      void window.clipboardAPI.hideWindow();
    }
  });
}

function isEditingInput(element) {
  const tag = element?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
    Boolean(element?.isContentEditable);
}
