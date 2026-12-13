const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const sourceRoots = [
  path.join(root, 'src', 'main'),
  path.join(root, 'src', 'preload'),
  path.join(root, 'src', 'renderer', 'scripts'),
  path.join(root, 'tests'),
];

function collectJavaScriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectJavaScriptFiles(fullPath);
    return entry.isFile() && entry.name.endsWith('.js') ? [fullPath] : [];
  });
}

let failed = false;
const files = sourceRoots.flatMap(collectJavaScriptFiles);

for (const file of files) {
  const isRendererModule = file.includes(`${path.sep}renderer${path.sep}`);
  const result = isRendererModule
    ? spawnSync(process.execPath, ['--input-type=module', '--check'], {
      input: fs.readFileSync(file),
      encoding: 'utf8',
    })
    : spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });

  if (result.status !== 0) {
    failed = true;
    process.stderr.write(result.stderr || `Syntax check failed: ${file}\n`);
  }
}

try {
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
} catch (error) {
  failed = true;
  process.stderr.write(`Invalid package.json: ${error.message}\n`);
}

if (failed) process.exit(1);
console.log(`Syntax check passed for ${files.length} JavaScript files.`);
