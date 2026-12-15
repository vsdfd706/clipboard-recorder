const { app, Menu, Tray, nativeImage } = require('electron');
const path = require('path');

function trayPreview(record) {
  const icon = record.pinned
    ? '📌'
    : record.type === 'image'
      ? '🖼️'
      : record.type === 'file'
        ? '📎'
        : '📝';
  const text = record.type === 'text'
    ? (record.content || '').replace(/\s+/g, ' ').trim()
    : record.file_name || '';
  return `${icon} ${(text || '[空白内容]').substring(0, 36)}`;
}

function createTray({
  isMonitoring,
  toggleMonitoring,
  showWindow,
  showQuickSearch,
  getRecentRecords,
  selectRecentRecord,
}) {
  const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  const tray = new Tray(icon.isEmpty()
    ? nativeImage.createFromPath(process.execPath)
    : icon.resize({ width: 16, height: 16 }));

  const buildMenu = () => {
    const monitoring = isMonitoring();
    const recent = getRecentRecords(5);
    const recentSubmenu = recent.length > 0
      ? recent.map((record) => ({
        label: trayPreview(record),
        click: () => void selectRecentRecord(record.id),
      }))
      : [{ label: '暂无记录', enabled: false }];
    const shortcutLabel = process.platform === 'darwin'
      ? '⌘⇧Space'
      : 'Ctrl+Shift+Space';

    return Menu.buildFromTemplate([
      {
        label: `快速搜索  ${shortcutLabel}`,
        click: () => showQuickSearch(),
      },
      {
        label: '最近记录',
        submenu: recentSubmenu,
      },
      { type: 'separator' },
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

module.exports = { createTray, trayPreview };
