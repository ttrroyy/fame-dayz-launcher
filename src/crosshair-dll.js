const { COPYFILE_EXCL } = require('node:fs').constants;
const { createHash, randomUUID } = require('node:crypto');
const { copyFile, link, lstat, readFile, rm } = require('node:fs/promises');
const path = require('node:path');
const { rasterSize, rasterSpans } = require('./crosshair');
const { replaceCrosshairFile } = require('./crosshair-session');

// These two FDZL builds lack the D3D11CreateDevice export imported by DayZ.
const incompatibleHooks = new Set([
  '5c6a413a227ac3c424c4258282672ba9807cea30904a59e68f776c1b0cb3e706',
  'd750ef516a9a1c9d474299220dfcf50d38c342a4aeeb44c6cbf4b8c8aa3fdbbb',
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

function dllPaths(directory, resourcesPath) {
  return {
    source: path.join(resourcesPath, 'fix', 'fdzl_crosshair.dll'),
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
    // Make the verified copy visible in one operation, without replacing a file at its destination.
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
  const { source, d3d, dxgi, backup } = dllPaths(directory, resourcesPath);
  const [owned, d3dBytes, dxgiBytes, saved] = await Promise.all([readDll(source), readDll(d3d), readDll(dxgi), readDll(backup)]);
  const hasHook = Boolean(dxgiBytes && (owned?.equals(dxgiBytes) || isIncompatibleHook(dxgiBytes)));
  if (saved) {
    if (saved.subarray(0, 2).toString() !== 'MZ') throw new Error('Резервный файл не распознан: ' + backup);
    const target = reshadeFix ? d3d : dxgi;
    let targetBytes = await readDll(target);
    if (targetBytes && !targetBytes.equals(saved) && !(hasHook && owned?.equals(targetBytes))) {
      throw new Error('Не удалось вернуть ReShade: файл ' + target + ' уже занят. Резервная копия: ' + backup);
    }
    if (hasHook) await removeMatching(dxgi, dxgiBytes);
    if (target === dxgi) targetBytes = await readDll(dxgi);
    if (targetBytes) await rm(target, { force: true });
    await copyVerified(backup, target, saved);
    if (!(await readDll(target))?.equals(saved)) throw new Error('Не удалось проверить восстановленный ReShade: ' + target);
    await removeMatching(backup, saved);
    // Clean up dxgi.dll if it still has the original (interrupted copy scenario)
    if (target !== dxgi) {
      const dxgiNow = await readDll(dxgi);
      if (dxgiNow && dxgiNow.equals(saved)) await rm(dxgi, { force: true });
    }
  } else if (hasHook) {
    await removeMatching(dxgi, dxgiBytes);
  }
  if (hasHook) await rm(path.join(directory, 'fdzl_crosshair.json'), { force: true });
}

async function writeDllCrosshair(directory, design, resourcesPath, reshadeFix, options) {
  const { source, d3d, dxgi, backup } = dllPaths(directory, resourcesPath);
  const [hook, d3dBytes, dxgiBytes] = await Promise.all([readDll(source), readDll(d3d), readDll(dxgi)]);
  if (!hook) throw new Error('DLL прицела FDZL отсутствует в сборке.');
  if (isIncompatibleHook(hook)) {
    const error = new Error('В этой сборке DLL прицела D3D несовместима с DayZ.');
    error.code = 'FDZL_D3D_UNSUPPORTED';
    throw error;
  }
  // Hudsight-style: back up the original DLL and drop our hook in dxgi.dll
  const isOurHook = dxgiBytes && hook.equals(dxgiBytes);
  if (d3dBytes && isReshadeDll(d3dBytes) && dxgiBytes && isReshadeDll(dxgiBytes))
    throw new Error('Найдены две DLL ReShade. Оба файла сохранены.');
  try {
    const origFile = reshadeFix ? d3d : dxgi;
    const origBytes = reshadeFix ? d3dBytes : dxgiBytes;
    if (origBytes && !hook.equals(origBytes)) {
      await rm(backup, { force: true }).catch(() => {});
      await moveReshadeDll(origFile, backup, origBytes);
    }
    if (dxgiBytes && isOurHook) await removeMatching(dxgi, dxgiBytes);
    await copyVerified(source, dxgi, hook);
    await writeDllJson(directory, design, options);
  } catch (error) {
    try { await removeDllCrosshair(directory, resourcesPath, reshadeFix); }
    catch (restoreError) { throw new Error(error.message + ' ' + restoreError.message); }
    throw error;
  }
}

module.exports = { designToConfig, buildDllJson, writeDllJson, readDll, isReshadeDll,
  moveReshadeDll, writeDllCrosshair, removeDllCrosshair, incompatibleHooks };
