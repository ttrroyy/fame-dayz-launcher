const { COPYFILE_EXCL } = require('node:fs').constants;
const { createHash, randomUUID } = require('node:crypto');
const { copyFile, link, lstat, readFile, rm } = require('node:fs/promises');
const path = require('node:path');
const { rasterSize, rasterSpans } = require('./crosshair');
const { replaceCrosshairFile } = require('./crosshair-session');

// FDZL builds that lack the D3D11CreateDevice export (old DXGI-only proxies).
// DayZ imports D3D11CreateDevice from d3d11.dll; without it the load fails.
const incompatibleHooks = new Set([
  '5c6a413a227ac3c424c4258282672ba9807cea30904a59e68f776c1b0cb3e706',
  'd750ef516a9a1c9d474299220dfcf50d38c342a4aeeb44c6cbf4b8c8aa3fdbbb',
  // 218112-byte DXGI-only build found in game folders (2026-11-29)
  'aac02ae3d38e258b4cbebce1fbbae96f2edbe54adb8fe76d12acda0bd82fbd27',
]);
const isIncompatibleHook = bytes => incompatibleHooks.has(createHash('sha256').update(bytes).digest('hex'));

function designToConfig(design) {
  const hex = design.color || '#f5f5f5';
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const hasPixels = Boolean(design.imagePreset || design.layers);
  let pixels;
  if (hasPixels) {
    const rgba = Buffer.alloc(rasterSize ** 2 * 4);
    for (const [x, y, width, ink] of rasterSpans(design)) {
      const offset = ((y + rasterSize / 2) * rasterSize + x + rasterSize / 2) * 4;
      rgba.fill(Buffer.from(ink, 'hex'), offset, offset + width * 4);
    }
    pixels = rgba.toString('hex');
  }
  return {
    enabled: true,
    shape: hasPixels ? 4 : Math.max(0, ['cross', 'dot', 'circle', 'chevron'].indexOf(design.shape)),
    size: design.size,
    gap: design.gap,
    thickness: design.thickness,
    stretch: design.stretch,
    r, g, b,
    opacity: design.opacity / 100,
    outline: design.outline !== false,
    chevronHeight: design.chevronHeight ?? 4,
    ...(pixels ? { pixels } : {}),
  };
}

function buildDllJson(design, options) {
  const config = designToConfig(design);
  if (options) {
    if (typeof options.enabled === 'boolean') config.enabled = options.enabled;
  }
  return config;
}

async function writeDllJson(directory, design, options) {
  if (!directory) return;
  const config = buildDllJson(design, options);
  await replaceCrosshairFile(path.join(directory, 'fdzl_crosshair.json'), JSON.stringify(config, null, 2));
}

async function readDll(file) {
  const entry = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!entry) return null;
  if (!entry.isFile()) throw new Error('DLL не является обычным файлом: ' + file);
  return readFile(file);
}

function isReshadeDll(bytes) {
  return bytes?.subarray(0, 2).toString() === 'MZ' && bytes.includes('ReShadeVersion\0');
}

// Hudsight-style: hook DLL + injector live in the game folder under their own names.
// d3d11.dll / dxgi.dll stay untouched (ReShade can remain in d3d11.dll).
function dllPaths(directory, resourcesPath) {
  return {
    source: path.join(resourcesPath, 'fix', 'fdzl_crosshair.dll'),
    injectorSource: path.join(resourcesPath, 'fix', 'fdzl_inject.exe'),
    gameDll: path.join(directory, 'fdzl_crosshair.dll'),
    gameInjector: path.join(directory, 'fdzl_inject.exe'),
    json: path.join(directory, 'fdzl_crosshair.json'),
    // Old paths for migration (d3d11.dll / dxgi.dll / backup)
    d3d: path.join(directory, 'd3d11.dll'),
    dxgi: path.join(directory, 'dxgi.dll'),
    backup: path.join(directory, 'fdzl-reshade-backup.dll'),
  };
}

async function removeMatching(file, expected) {
  if (!(await readDll(file))?.equals(expected)) throw new Error('DLL изменилась во время операции: ' + file);
  await rm(file);
}

async function copyVerified(file, target, expected) {
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await copyFile(file, temporary, COPYFILE_EXCL);
    if (!(await readDll(temporary))?.equals(expected)) throw new Error('Не удалось проверить копию DLL: ' + target);
    await link(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

async function moveReshadeDll(file, target, expected) {
  await copyVerified(file, target, expected);
  await removeMatching(file, expected);
}

async function removeDllCrosshair(directory, resourcesPath, reshadeFix) {
  if (!directory) return;
  const { source, gameDll, gameInjector, json, d3d, dxgi, backup } = dllPaths(directory, resourcesPath);
  const [owned, gameDllBytes, d3dBytes, dxgiBytes, saved] = await Promise.all([
    readDll(source), readDll(gameDll), readDll(d3d), readDll(dxgi), readDll(backup),
  ]);

  let hadFiles = false;

  // Remove injected DLL + injector from game folder
  if (gameDllBytes && (owned?.equals(gameDllBytes) || isIncompatibleHook(gameDllBytes))) {
    await rm(gameDll, { force: true });
    hadFiles = true;
  }
  if (await readDll(gameInjector)) {
    await rm(gameInjector, { force: true });
    hadFiles = true;
  }

  // Migration: clean up old hook from d3d11.dll / dxgi.dll
  const hasHook = Boolean(d3dBytes && (owned?.equals(d3dBytes) || isIncompatibleHook(d3dBytes)));
  const hasHookInDxgi = Boolean(dxgiBytes && (owned?.equals(dxgiBytes) || isIncompatibleHook(dxgiBytes)));
  if (saved) {
    if (saved.subarray(0, 2).toString() !== 'MZ') throw new Error('Резервный файл не распознан: ' + backup);
    let targetBytes = await readDll(d3d);
    if (targetBytes && !targetBytes.equals(saved) && !(hasHook && owned?.equals(targetBytes))) {
      throw new Error('Не удалось вернуть ReShade: файл ' + d3d + ' уже занят. Резервная копия: ' + backup);
    }
    if (hasHook) await removeMatching(d3d, d3dBytes);
    if (targetBytes) await rm(d3d, { force: true });
    await copyVerified(backup, d3d, saved);
    if (!(await readDll(d3d))?.equals(saved)) throw new Error('Не удалось проверить восстановленный ReShade: ' + d3d);
    await removeMatching(backup, saved);
    hadFiles = true;
  } else if (hasHook) {
    await removeMatching(d3d, d3dBytes);
    hadFiles = true;
  }
  if (hasHookInDxgi) await removeMatching(dxgi, dxgiBytes);
  if (hadFiles || hasHook || hasHookInDxgi) await rm(json, { force: true });
}

async function writeDllCrosshair(directory, design, resourcesPath, reshadeFix, options) {
  const { source, injectorSource, gameDll, gameInjector, json, d3d, dxgi, backup } = dllPaths(directory, resourcesPath);
  const [hook, inj, d3dBytes, dxgiBytes] = await Promise.all([
    readDll(source), readDll(injectorSource), readDll(d3d), readDll(dxgi),
  ]);
  if (!hook) throw new Error('DLL прицела FDZL отсутствует в сборке.');
  if (!inj) throw new Error('Инжектор FDZL отсутствует в сборке.');
  if (isIncompatibleHook(hook)) {
    const error = new Error('В этой сборке DLL прицела D3D несовместима с DayZ.');
    error.code = 'FDZL_D3D_UNSUPPORTED';
    throw error;
  }
  try {
    // Migration: clean up old hook from d3d11.dll / dxgi.dll
    const hasHook = Boolean(d3dBytes && (hook.equals(d3dBytes) || isIncompatibleHook(d3dBytes)));
    const hasHookInDxgi = Boolean(dxgiBytes && (hook.equals(dxgiBytes) || isIncompatibleHook(dxgiBytes)));
    if (hasHook) {
      const saved = await readDll(backup);
      if (saved && saved.subarray(0, 2).toString() === 'MZ' && !saved.equals(d3dBytes)) {
        await removeMatching(d3d, d3dBytes);
        await rm(d3d, { force: true });
        await copyVerified(backup, d3d, saved);
        await removeMatching(backup, saved);
      } else {
        await removeMatching(d3d, d3dBytes);
      }
    }
    if (hasHookInDxgi) await removeMatching(dxgi, dxgiBytes);

    // Place injection files in game folder
    await rm(gameDll, { force: true }).catch(() => {});
    await copyVerified(source, gameDll, hook);
    await rm(gameInjector, { force: true }).catch(() => {});
    await copyVerified(injectorSource, gameInjector, inj);
    await writeDllJson(directory, design, options);
  } catch (error) {
    try { await removeDllCrosshair(directory, resourcesPath, reshadeFix); }
    catch (restoreError) { throw new Error(error.message + ' ' + restoreError.message); }
    throw error;
  }
}

module.exports = { designToConfig, buildDllJson, writeDllJson, readDll, isReshadeDll,
  moveReshadeDll, writeDllCrosshair, removeDllCrosshair, incompatibleHooks, dllPaths };
