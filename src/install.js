const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { readFile, stat } = require('node:fs/promises');
const path = require('node:path');

async function validInstall(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) return false;
  const files = await Promise.all(['steam_api64.dll', 'DayZ_BE.exe', 'DayZ_x64.exe'].map(file =>
    stat(path.join(directory, file)).then(result => result.isFile(), () => false)));
  return files.every(Boolean);
}

async function findDayz() {
  const registry = await promisify(execFile)('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
    { windowsHide: true }).then(({ stdout }) => stdout.match(/REG_SZ\s+([^\r\n]+)/u)?.[1].trim(), () => null);
  const roots = [registry, path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam')].filter(Boolean);
  for (const root of new Set(roots)) {
    const descriptor = await readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').catch(() => '');
    const libraries = [...descriptor.matchAll(/"path"\s+"((?:\\.|[^"\\])*)"/gu)]
      .map(match => match[1].replace(/\\\\/gu, '\\'));
    for (const library of new Set([root, ...libraries])) {
      const steamapps = path.join(library, 'steamapps');
      const manifest = await readFile(path.join(steamapps, 'appmanifest_221100.acf'), 'utf8').catch(() => '');
      const name = manifest.match(/"installdir"\s+"([^"\\/]+)"/iu)?.[1] || 'DayZ';
      if (name === '.' || name === '..') continue;
      const directory = path.join(steamapps, 'common', name);
      if (await validInstall(directory)) return directory;
    }
  }
  return null;
}

module.exports = { findDayz, validInstall };
