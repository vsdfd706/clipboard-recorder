const { execFile } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);

async function sendPasteKeystroke(platform = process.platform) {
  try {
    if (platform === 'win32') {
      await run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "(New-Object -ComObject WScript.Shell).SendKeys('^v')",
      ], { timeout: 3000, windowsHide: true });
      return true;
    }
    if (platform === 'darwin') {
      await run('osascript', [
        '-e',
        'tell application "System Events" to keystroke "v" using command down',
      ], { timeout: 3000 });
      return true;
    }
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

module.exports = { sendPasteKeystroke };
