const { app, BrowserWindow, globalShortcut } = require('electron');

function createQuickSearchController({
  preloadPath,
  htmlPath,
  iconPath,
  accelerator,
}) {
  let win = null;
  let registered = false;

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;

    win = new BrowserWindow({
      width: 680,
      height: 520,
      minWidth: 680,
      minHeight: 520,
      maxWidth: 680,
      maxHeight: 520,
      show: false,
      frame: false,
      transparent: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      movable: true,
      icon: iconPath,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.loadFile(htmlPath);
    win.on('blur', () => hide());
    win.on('close', (event) => {
      if (!app.isQuitting && !win.isDestroyed()) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on('closed', () => {
      win = null;
    });
    return win;
  }

  function show() {
    const target = ensureWindow();
    target.center();
    target.show();
    target.focus();
    if (target.webContents.isLoading()) {
      target.webContents.once('did-finish-load', () => {
        if (!target.isDestroyed()) target.webContents.send('quick:shown');
      });
    } else {
      target.webContents.send('quick:shown');
    }
  }

  function hide() {
    if (win && !win.isDestroyed()) win.hide();
  }

  function refresh() {
    if (win && !win.isDestroyed() && win.isVisible()) {
      win.webContents.send('quick:shown');
    }
  }

  function register() {
    if (registered) return true;
    registered = globalShortcut.register(accelerator, show);
    return registered;
  }

  function unregister() {
    if (registered) globalShortcut.unregister(accelerator);
    registered = false;
  }

  return {
    show,
    hide,
    refresh,
    register,
    unregister,
    getWindow: () => (win && !win.isDestroyed() ? win : null),
  };
}

module.exports = { createQuickSearchController };
