const SETTING_IDS = {
  launchOnStartup: 'setting-launch-startup',
  minimizeToTray: 'setting-minimize-tray',
  monitoringEnabled: 'setting-monitor-enabled',
  notifyNewRecord: 'setting-notify',
  maxRecords: 'setting-max-records',
};

let initialized = false;
let loadToken = 0;

export function initSettings() {
  if (initialized) return;
  initialized = true;

  document.getElementById('theme-light').addEventListener('click', () => {
    void setTheme('light');
  });
  document.getElementById('theme-dark').addEventListener('click', () => {
    void setTheme('dark');
  });

  for (const [key, id] of Object.entries(SETTING_IDS)) {
    const element = document.getElementById(id);
    element.addEventListener('change', async () => {
      const value = element.type === 'checkbox'
        ? element.checked
        : Math.max(0, Math.min(1_000_000, parseInt(element.value, 10) || 0));

      const result = await window.clipboardAPI.setSetting(key, value);
      if (!result.ok) {
        alert(result.error || '设置保存失败');
        await loadSettings();
      }
    });
  }
}

async function setTheme(theme) {
  applyTheme(theme);
  const result = await window.clipboardAPI.setSetting('theme', theme);
  if (!result.ok) {
    alert(result.error || '主题保存失败');
    await loadSettings();
  }
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : '');
  document.getElementById('theme-light').classList.toggle('active', !isDark);
  document.getElementById('theme-dark').classList.toggle('active', isDark);
}

export async function loadSettings() {
  const token = ++loadToken;
  const settings = await window.clipboardAPI.getSettings();
  if (token !== loadToken) return;

  document.getElementById('setting-launch-startup').checked =
    Boolean(settings.launchOnStartup);
  document.getElementById('setting-minimize-tray').checked =
    settings.minimizeToTray !== false;
  document.getElementById('setting-monitor-enabled').checked =
    settings.monitoringEnabled !== false;
  document.getElementById('setting-notify').checked =
    Boolean(settings.notifyNewRecord);
  document.getElementById('setting-max-records').value =
    String(settings.maxRecords || 0);

  applyTheme(settings.theme === 'dark' ? 'dark' : 'light');
}
