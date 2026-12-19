const { execFile } = require('node:child_process');
const { lstat, mkdtemp, readFile, rename, rm, writeFile } = require('node:fs/promises');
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

async function restoreBattleye(directory, archive, signal, checkStopped) {
  const zip = await readFile(archive);
  signal.throwIfAborted();
  const installed = path.join(directory, 'BattlEye');
  const temporary = await mkdtemp(path.join(directory, '.fdzl-battleye-'));
  const previous = path.join(temporary, 'previous');
  const extracted = path.join(temporary, 'BattlEye');
  let keepBackup = false;
  try {
    const localZip = path.join(temporary, 'source.zip');
    await writeFile(localZip, zip, { flag: 'wx' });
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await exec(tar, ['-xf', localZip, '-C', temporary], { windowsHide: true, signal });
    const current = await directoryEntry(installed);
    // Already our files byte for byte: leave them alone.
    if (current?.isDirectory() && !current.isSymbolicLink() && await sameTree(extracted, installed, [])) return false;
    if (current && (!current.isDirectory() || current.isSymbolicLink())) {
      throw new Error('Папка BattlEye не является обычной папкой DayZ.');
    }
    await checkStopped();
    signal.throwIfAborted();
    if (current) await rename(installed, previous);
    try {
      signal.throwIfAborted();
      await rename(extracted, installed);
    } catch (error) {
      if (current) {
        try {
          await rename(previous, installed);
        } catch {
          keepBackup = true;
          throw new Error('Не удалось вернуть папку BattlEye. Исходные файлы сохранены в ' + previous);
        }
      }
      throw error;
    }
    return true;
  } finally {
    if (!keepBackup) await rm(temporary, { recursive: true, force: true }).catch(error => {
      console.warn('FDZL BattlEye cleanup:', error.message);
    });
  }
}

module.exports = restoreBattleye;
