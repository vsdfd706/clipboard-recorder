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
  const win = new BrowserWindow({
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

  try {
    await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    const result = await waitFor(() => win.webContents.executeJavaScript(`(() => {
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
    console.log('Renderer smoke test passed!');
    app.exit(0);
  } catch (error) {
    console.error('Renderer smoke test failed:', error);
    app.exit(1);
  }
});
