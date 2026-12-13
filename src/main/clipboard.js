const { clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

const POLL_INTERVAL_MS = 300;
const FILE_FORMATS = new Set([
  'CF_HDROP',
  'NSFilenamesPboardType',
  'text/uri-list',
  'x-special/gnome-copied-files',
]);

function hasImageFormat(formats) {
  return formats.some((format) => (
    /^image\//i.test(format) ||
    /public\.(png|tiff|jpeg)/i.test(format)
  ));
}

function normalizeFileCandidate(value) {
  const candidate = value.trim().replace(/^file:\/\//i, '');
  if (!candidate) return null;
  try {
    const filePath = /^file:\/\//i.test(value.trim())
      ? fileURLToPath(value.trim())
      : decodeURIComponent(candidate);
    return path.isAbsolute(filePath) && filePath.length > path.parse(filePath).root.length
      ? filePath
      : null;
  } catch {
    return null;
  }
}

function parseFileList(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map(String).map(normalizeFileCandidate).filter(Boolean);
  }

  const candidates = [];
  if (Buffer.isBuffer(value)) {
    const utf16Text = value.toString('utf16le');
    const utf8Text = value.toString('utf8');
    const looksLikeUtf16 = value.length > 3 && value[1] === 0 && value[3] === 0;
    candidates.push(...(looksLikeUtf16 ? [utf16Text, utf8Text] : [utf8Text, utf16Text]));
  } else {
    candidates.push(String(value).replace(/^copy\n/i, ''));
  }

  for (const candidate of candidates) {
    const files = candidate
      .split(/\0|\r?\n/)
      .map(normalizeFileCandidate)
      .filter(Boolean);
    if (files.length > 0) return [...new Set(files)];
  }
  return [];
}

function readClipboardFiles(formats) {
  const fileFormat = formats.find((format) => FILE_FORMATS.has(format));
  if (!fileFormat) return [];

  try {
    let value = clipboard.read(fileFormat);
    if ((!value || value.length === 0) && fileFormat === 'text/uri-list') {
      value = clipboard.readText('text/uri-list');
    }
    return parseFileList(value);
  } catch {
    return [];
  }
}

class ClipboardMonitor {
  /**
   * @param {object} db - Kept for compatibility with callers that inject the DB.
   * @param {string} imagesDir - Directory for app-owned images.
   * @param {string} filesDir - Reserved for app-owned files.
   * @param {(record: object) => void|Promise<void>} onNewRecord
   */
  constructor(db, imagesDir, filesDir, onNewRecord) {
    this.db = db;
    this.imagesDir = imagesDir;
    this.filesDir = filesDir;
    this.onNewRecord = onNewRecord;
    this._running = false;
    this._timer = null;
    this._lastHash = null;
    this._interval = POLL_INTERVAL_MS;
  }

  start() {
    if (this._running) return;
    this._running = true;
    void this._poll();
  }

  stop() {
    this._running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  isRunning() {
    return this._running;
  }

  async _poll() {
    if (!this._running) return;

    try {
      await this._checkClipboard();
    } catch (error) {
      // Clipboard ownership can change while it is read. A later poll retries.
      if (process.env.NODE_ENV === 'development') {
        console.warn('Clipboard poll failed:', error);
      }
    } finally {
      if (this._running) {
        this._timer = setTimeout(() => void this._poll(), this._interval);
      }
    }
  }

  async _checkClipboard() {
    const formats = clipboard.availableFormats();

    // File copies commonly also expose text. Check files first so they are not
    // misclassified as plain text.
    const files = readClipboardFiles(formats);
    if (files.length > 0) {
      const hash = this._hash('file', files.join('\0'));
      if (hash !== this._lastHash) {
        await this._emitRecord({
          type: 'file',
          content: files.join('\n'),
          filePath: files[0],
          fileName: path.basename(files[0]),
          files,
        });
        this._lastHash = hash;
      }
      return;
    }

    if (hasImageFormat(formats)) {
      const image = clipboard.readImage();
      if (!image.isEmpty()) {
        // Hash the bitmap rather than re-encoding every PNG and then converting
        // it to base64 on every poll.
        const bitmap = image.toBitmap();
        const hash = this._hash('image', bitmap);
        if (hash !== this._lastHash) {
          await this._emitRecord({ type: 'image', imageBuffer: image.toPNG() });
          this._lastHash = hash;
        }
      }
      return;
    }

    const text = clipboard.readText();
    if (text) {
      const hash = this._hash('text', text);
      if (hash !== this._lastHash) {
        await this._emitRecord({ type: 'text', content: text });
        this._lastHash = hash;
      }
    }
  }

  _hash(kind, value) {
    return crypto.createHash('sha256').update(kind).update(value).digest('hex');
  }

  async _emitRecord({ type, content, imageBuffer, filePath, fileName }) {
    const id = crypto.randomUUID();
    let persistedFilePath = null;
    let persistedFileName = null;

    if (type === 'image' && imageBuffer) {
      persistedFileName = `${id}.png`;
      persistedFilePath = path.join(this.imagesDir, persistedFileName);
      await fs.promises.mkdir(this.imagesDir, { recursive: true });
      await fs.promises.writeFile(persistedFilePath, imageBuffer);
    }

    if (type === 'file') {
      persistedFileName = fileName;
      persistedFilePath = filePath;
    }

    await this.onNewRecord({
      id,
      type,
      content: content || null,
      filePath: persistedFilePath,
      fileName: persistedFileName,
    });
  }
}

module.exports = {
  ClipboardMonitor,
  parseFileList,
  POLL_INTERVAL_MS,
};
