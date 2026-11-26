const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const digest = '8feea93d74f74a1780aa3aec57e30bfd381b2a18149cf5f0a4e4fc7f207d121f';
const exec = promisify(execFile);

async function directoryEntry(target) {
  return lstat(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function matchesInstalledBinaries(installed, extracted) {
  for (const entry of await readdir(installed, { withFileTypes: true })) {
    if (!/\.(?:dll|exe|sys)$/iu.test(entry.name)) continue;
    const replacement = path.join(extracted, entry.name);
    if (!entry.isFile() || !(await directoryEntry(replacement))?.isFile()) return false;
    if (!(await readFile(path.join(installed, entry.name))).equals(await readFile(replacement))) return false;
  }
  return true;
}

async function restoreBattleye(directory, archive, signal, checkStopped) {
  const zip = await readFile(archive);
  if (createHash('sha256').update(zip).digest('hex') !== digest) {
    throw new Error('Архив BattlEye отличается от проверенной копии.');
  }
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
    if (current && (!current.isDirectory() || current.isSymbolicLink())) {
      throw new Error('Папка BattlEye не является обычной папкой DayZ.');
    }
    if (current && !await matchesInstalledBinaries(installed, extracted)) return false;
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
