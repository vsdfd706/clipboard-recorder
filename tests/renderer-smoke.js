const assert = require('assert/strict');
const path = require('path');
const { app, BrowserWindow } = require('electron');

app.commandLine.appendSwitch('no-sandbox');

async function waitFor(check, timeoutMs = 5000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Renderer smoke test timed out');
}

app.whenReady().then(async () => {
  const mainWindow = new BrowserWindow({
    show: false,
    width: 960,
    height: 680,
    webPreferences: {
      preload: path.join(__dirname, 'renderer-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const quickWindow = new BrowserWindow({
    show: false,
    width: 680,
    height: 520,
    webPreferences: {
      preload: path.join(__dirname, 'quick-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  try {
    await mainWindow.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    const result = await waitFor(() => mainWindow.webContents.executeJavaScript(`(() => {
      const item = document.querySelector('.record-item');
      if (!item) return null;
      return {
        recordCount: document.querySelectorAll('.record-item').length,
        monitorText: document.getElementById('monitor-badge').textContent,
        theme: document.documentElement.getAttribute('data-theme'),
        paginationHidden: document.getElementById('pagination').hidden,
      };
    })()`));

    assert.equal(result.recordCount, 1);
    assert.match(result.monitorText, /监控中/);
    assert.equal(result.theme, 'dark');
    assert.equal(result.paginationHidden, true);

    await mainWindow.webContents.executeJavaScript(
      "document.querySelector('.record-item').click(); true",
    );
    const detail = await waitFor(() => mainWindow.webContents.executeJavaScript(`(() => {
      const content = document.getElementById('detail-content');
      if (content.style.display === 'none') return null;
      return {
        pinText: document.getElementById('btn-pin-record').textContent,
      };
    })()`));
    assert.match(detail.pinText, /置顶/);

    await mainWindow.webContents.executeJavaScript(
      "document.getElementById('btn-pin-record').click(); true",
    );
    const pinned = await waitFor(() => mainWindow.webContents.executeJavaScript(`(() => {
      const button = document.getElementById('btn-pin-record');
      return button.dataset.pinned === 'true' ? button.textContent : null;
    })()`));
    assert.match(pinned, /取消置顶/);

    await quickWindow.loadFile(
      path.join(__dirname, '..', 'src', 'renderer', 'quick.html'),
    );
    const quick = await waitFor(() => quickWindow.webContents.executeJavaScript(`(() => {
      const rows = document.querySelectorAll('.quick-item');
      if (rows.length !== 2) return null;
      return {
        rowCount: rows.length,
        firstText: rows[0].textContent,
        status: document.getElementById('quick-status').textContent,
        theme: document.documentElement.getAttribute('data-theme'),
      };
    })()`));

    assert.equal(quick.rowCount, 2);
    assert.match(quick.firstText, /📌|pinned clipboard item/);
    assert.match(quick.status, /2 条/);
    assert.equal(quick.theme, 'dark');

    await quickWindow.webContents.executeJavaScript(`(() => {
      const input = document.getElementById('quick-input');
      input.value = 'pinned';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const filtered = await waitFor(() => quickWindow.webContents.executeJavaScript(`(() => {
      const rows = document.querySelectorAll('.quick-item');
      return rows.length === 1 ? {
        rowCount: rows.length,
        status: document.getElementById('quick-status').textContent,
      } : null;
    })()`));
    assert.equal(filtered.rowCount, 1);
    assert.match(filtered.status, /1 条/);

    await quickWindow.webContents.executeJavaScript(
      'window.__quickTest.triggerShown(); true',
    );
    await waitFor(() => quickWindow.webContents.executeJavaScript(
      "document.querySelectorAll('.quick-item').length === 2",
    ));
    await quickWindow.webContents.executeJavaScript(`(() => {
      const input = document.getElementById('quick-input');
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
      }));
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
      }));
    })()`);
    await waitFor(() => quickWindow.webContents.executeJavaScript(
      'window.__quickTest.getChoices().length === 1',
    ));
    const choices = await quickWindow.webContents.executeJavaScript(
      'window.__quickTest.getChoices()',
    );
    assert.deepEqual(choices[0], {
      id: '00000000-0000-4000-8000-000000000012',
      paste: true,
    });

    console.log('Renderer smoke test passed!');
    quickWindow.destroy();
    mainWindow.destroy();
    app.exit(0);
  } catch (error) {
    console.error('Renderer smoke test failed:', error);
    app.exit(1);
  }
});
