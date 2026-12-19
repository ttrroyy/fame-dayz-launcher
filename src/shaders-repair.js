const { execFile } = require('node:child_process');
const { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const sameTree = require('./same-tree');

const exec = promisify(execFile);

async function directoryEntry(target) {
  return lstat(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function restoreShaders(directory, archive, signal) {
  const zip = await readFile(archive);
  signal?.throwIfAborted();
  const target = path.join(directory, 'reshade-shaders', 'Shaders');
  await mkdir(path.join(directory, 'reshade-shaders'), { recursive: true });
  const temporary = await mkdtemp(path.join(directory, 'reshade-shaders', '.fdzl-shaders-'));
  const previous = path.join(temporary, 'previous');
  const extracted = path.join(temporary, 'Shaders');
  let keepBackup = false;
  try {
    const localZip = path.join(temporary, 'source.zip');
    await writeFile(localZip, zip, { flag: 'wx' });
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await exec(tar, ['-xf', localZip, '-C', temporary], { windowsHide: true, signal });
    const current = await directoryEntry(target);
    // Already our files byte for byte: leave them alone.
    if (current?.isDirectory() && !current.isSymbolicLink() && await sameTree(extracted, target, ['fdzl_xhair.fx'])) return false;
    if (current && (!current.isDirectory() || current.isSymbolicLink())) {
      throw new Error('Папка Shaders не является обычной папкой.');
    }
    signal?.throwIfAborted();
    if (current) await rename(target, previous);
    try {
      signal?.throwIfAborted();
      await rename(extracted, target);
    } catch (error) {
      if (current) {
        try {
          await rename(previous, target);
        } catch {
          keepBackup = true;
          throw new Error('Не удалось вернуть папку Shaders. Исходные файлы сохранены в ' + previous);
        }
      }
      throw error;
    }
    return true;
  } finally {
    if (!keepBackup) await rm(temporary, { recursive: true, force: true }).catch(error => {
      console.warn('FDZL Shaders cleanup:', error.message);
    });
  }
}

module.exports = restoreShaders;
