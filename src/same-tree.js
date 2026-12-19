const { lstat, readdir, readFile } = require('node:fs/promises');
const path = require('node:path');

// True when every file and folder under source exists under target with identical bytes and
// target has nothing else, apart from the entries in `extra` (paths relative to target, '/'-separated).
async function sameTree(source, target, extra = []) {
  const allowed = new Set(extra.map(name => name.toLowerCase()));
  const entries = async (root, relative) => {
    const items = await readdir(path.join(root, relative), { withFileTypes: true });
    return new Map(items.map(item => [item.name.toLowerCase(), item]));
  };
  const walk = async relative => {
    const targetInfo = await lstat(path.join(target, relative)).catch(() => null);
    if (!targetInfo?.isDirectory() || targetInfo.isSymbolicLink()) return false;
    const [wanted, present] = await Promise.all([entries(source, relative), entries(target, relative)]);
    for (const [key, item] of present) {
      if (!wanted.has(key) && !allowed.has(path.posix.join(relative.split(path.sep).join('/'), key))) return false;
    }
    for (const [key, item] of wanted) {
      const other = present.get(key);
      const child = path.join(relative, item.name);
      if (!other) return false;
      if (item.isDirectory()) {
        if (!other.isDirectory() || !await walk(path.join(relative, other.name))) return false;
      } else {
        if (!other.isFile()) return false;
        const [a, b] = [path.join(source, child), path.join(target, relative, other.name)];
        const [sizeA, sizeB] = await Promise.all([lstat(a), lstat(b)]).then(list => list.map(info => info.size));
        if (sizeA !== sizeB || !(await readFile(a)).equals(await readFile(b))) return false;
      }
    }
    return true;
  };
  return walk('');
}

module.exports = sameTree;
