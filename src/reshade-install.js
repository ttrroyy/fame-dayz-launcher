const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { lstat, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { isReshadeDll, moveReshadeDll, readDll } = require('./reshade-dll');
const restoreShaders = require('./shaders-repair');

const exec = promisify(execFile);
const setupName = 'ReShade_Setup_6.3.3.exe';
const dllHash = 'addd7847855ad1213d3f22ee9ffe9752a424a290f5ac52160f9d4f783201162f';
const defaultConfig = ['[GENERAL]', 'EffectSearchPaths=.\\reshade-shaders\\Shaders\\**',
  'TextureSearchPaths=.\\reshade-shaders\\Textures\\**', '', '[INPUT]', 'KeyOverlay=36,0,0,0', ''].join('\r\n');

async function installed(directory) {
  const files = await Promise.all(['d3d11.dll', 'dxgi.dll'].map(name => readDll(path.join(directory, name))));
  return files.some(isReshadeDll);
}

// The official setup is a program with a ZIP attached: take the 64-bit DLL out of it without running it.
async function installReshade(directory, resources) {
  if (await installed(directory)) return false;
  const temporary = await mkdtemp(path.join(tmpdir(), 'fdzl-reshade-'));
  try {
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await exec(tar, ['-xf', path.join(resources, setupName), '-C', temporary, 'ReShade64.dll'], { windowsHide: true });
    const source = path.join(temporary, 'ReShade64.dll');
    const bytes = await readDll(source);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== dllHash) {
      throw new Error('Установщик ReShade повреждён. Переустановите FDZL.');
    }
    const shaders = path.join(directory, 'reshade-shaders', 'Shaders');
    if (!await lstat(shaders).catch(() => null)) await restoreShaders(directory, path.join(resources, 'Shaders.zip'));
    // An existing ReShade.ini holds the user's settings.
    await writeFile(path.join(directory, 'ReShade.ini'), defaultConfig, { flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    const target = path.join(directory, 'd3d11.dll');
    const other = await readDll(target);
    if (other) await moveReshadeDll(target, path.join(directory, 'd3d11.dll.fdzl-' + Date.now() + '.bak'), other);
    await moveReshadeDll(source, target, bytes);
    return true;
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
  }
}

// Removes ReShade itself. Its settings, presets and shaders stay for the next installation.
async function uninstallReshade(directory) {
  for (const name of ['d3d11.dll', 'dxgi.dll']) {
    const file = path.join(directory, name);
    if (isReshadeDll(await readDll(file))) await rm(file);
  }
  await rm(path.join(directory, 'ReShade.log'), { force: true });
}

module.exports = { installReshade, uninstallReshade };
