const { app, Menu, Tray, nativeImage } = require('electron');
const path = require('path');

function createTray({ getWin, isMonitoring, toggleMonitoring, showWindow }) {
  const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  const tray = new Tray(icon.isEmpty()
    ? nativeImage.createFromPath(process.execPath)
    : icon.resize({ width: 16, height: 16 }));

  const buildMenu = () => {
    const monitoring = isMonitoring();
    return Menu.buildFromTemplate([
      {
        label: monitoring ? '暂停监控' : '恢复监控',
        click: () => toggleMonitoring(),
      },
      {
        label: '显示窗口',
        click: () => showWindow(),
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]);
  };

  const refreshMenu = () => {
    tray.setToolTip(`剪贴簿 · ${isMonitoring() ? '监控中' : '已暂停'}`);
    tray.setContextMenu(buildMenu());
  };

  refreshMenu();
  tray.on('click', () => showWindow());
  tray.on('right-click', refreshMenu);
  tray.on('double-click', () => showWindow());

  return { tray, refreshMenu };
}

module.exports = { createTray };
