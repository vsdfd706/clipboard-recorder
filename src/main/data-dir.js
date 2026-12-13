const fs = require('fs');

function migrateLegacyData(legacyDir, currentDir) {
  if (!fs.existsSync(legacyDir) || fs.existsSync(currentDir)) {
    return { migrated: false, copied: false };
  }

  try {
    fs.renameSync(legacyDir, currentDir);
    return { migrated: true, copied: false };
  } catch (error) {
    // The legacy directory is deliberately left in place as a fallback.
    fs.cpSync(legacyDir, currentDir, { recursive: true });
    return { migrated: true, copied: true, moveError: error.message };
  }
}

module.exports = { migrateLegacyData };
