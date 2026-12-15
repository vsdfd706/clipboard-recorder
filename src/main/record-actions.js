const { clipboard, ClipboardItem } = require('electron');
const fs = require('fs');
const dbModule = require('./database');
const { sendPasteKeystroke } = require('./paste');

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function createRecordActions({
  db,
  pasteKeystroke = sendPasteKeystroke,
  waitForFocus = () => wait(140),
}) {
  async function copy(id) {
    const record = dbModule.getRecordById(db, id);
    if (!record) return { ok: false, error: '记录未找到' };

    try {
      if (record.type === 'text') {
        await clipboard.writeText(record.content || '');
      } else if (record.type === 'image' && record.file_path) {
        if (!fs.existsSync(record.file_path)) {
          return { ok: false, error: '图片文件已丢失' };
        }
        const buffer = fs.readFileSync(record.file_path);
        const item = new ClipboardItem({
          'image/png': new Blob([buffer], { type: 'image/png' }),
        });
        await clipboard.write([item]);
      } else if (record.type === 'file') {
        await clipboard.writeText(record.content || record.file_path || '');
      } else {
        return { ok: false, error: '不支持该记录类型' };
      }
      return { ok: true, copied: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  async function choose(id, { paste = true, onCopied } = {}) {
    const copied = await copy(id);
    if (!copied.ok || !paste) return copied;

    if (onCopied) await onCopied();
    await waitForFocus();
    const pasted = await pasteKeystroke();
    return pasted
      ? { ok: true, copied: true, pasted: true }
      : {
        ok: true,
        copied: true,
        pasted: false,
        warning: '内容已复制，但无法自动发送粘贴快捷键',
      };
  }

  return { copy, choose };
}

module.exports = { createRecordActions };
