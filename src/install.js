const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { readFile, stat } = require('node:fs/promises');
const path = require('node:path');
const exec = promisify(execFile);

async function dayzIsRunning() {
  const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq DayZ_x64.exe', '/FO', 'CSV', '/NH'],
    { windowsHide: true, timeout: 5000 });
  return /^"DayZ_x64\.exe",/imu.test(stdout);
}

async function steamRoots() {
  const registry = await exec('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
    { windowsHide: true }).then(({ stdout }) => stdout.match(/REG_SZ\s+([^\r\n]+)/u)?.[1].trim(), () => null);
  return new Set([registry, path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam')].filter(Boolean));
}

async function startSteamIfNeeded() {
  if (process.platform !== 'win32') return false;
  const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq steam.exe', '/FO', 'CSV', '/NH'],
    { windowsHide: true, timeout: 5000 });
  if (/^"steam\.exe",/imu.test(stdout)) return false;
  for (const root of await steamRoots()) {
    const executable = path.join(root, 'steam.exe');
    if (!await stat(executable).then(item => item.isFile(), () => false)) continue;
    return new Promise((resolve, reject) => {
      const child = spawn(executable, [], { cwd: root, detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(true); });
    });
  }
  return false;
}

async function validInstall(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) return false;
  const files = await Promise.all(['steam_api64.dll', 'DayZ_BE.exe', 'DayZ_x64.exe'].map(file =>
    stat(path.join(directory, file)).then(result => result.isFile(), () => false)));
  return files.every(Boolean);
}

function normalizeInstallPath(directory) {
  return path.normalize(directory).replace(/^[a-z](?=:)/u, letter => letter.toUpperCase());
}

async function findDayz() {
  for (const root of await steamRoots()) {
    const descriptor = await readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').catch(() => '');
    const libraries = [...descriptor.matchAll(/"path"\s+"((?:\\.|[^"\\])*)"/gu)]
      .map(match => match[1].replace(/\\\\/gu, '\\'));
    for (const library of new Set([root, ...libraries])) {
      const steamapps = path.join(library, 'steamapps');
      const manifest = await readFile(path.join(steamapps, 'appmanifest_221100.acf'), 'utf8').catch(() => '');
      const name = manifest.match(/"installdir"\s+"([^"\\/]+)"/iu)?.[1] || 'DayZ';
      if (name === '.' || name === '..') continue;
      const directory = path.join(steamapps, 'common', name);
      if (await validInstall(directory)) return normalizeInstallPath(directory);
    }
  }
  return null;
}

module.exports = { findDayz, validInstall, normalizeInstallPath, startSteamIfNeeded, dayzIsRunning };
