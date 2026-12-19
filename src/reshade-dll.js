const { COPYFILE_EXCL } = require('node:fs').constants;
const { createHash, randomUUID } = require('node:crypto');
const { copyFile, link, lstat, readFile, rm } = require('node:fs/promises');
const path = require('node:path');

const oldCrosshairDlls = new Set([
  '5c6a413a227ac3c424c4258282672ba9807cea30904a59e68f776c1b0cb3e706',
  'd750ef516a9a1c9d474299220dfcf50d38c342a4aeeb44c6cbf4b8c8aa3fdbbb',
  '561129ed262a5aecb3959821013a617c1c6211becf3239274786bbb418c091bb',
  'aac02ae3d38e258b4cbebce1fbbae96f2edbe54adb8fe76d12acda0bd82fbd27',
  'e6cab6b96b1b8dcce2a442900f52c6f66ebb105a7bf653976de76ae7081f58bb',
  '3e90d5d440bfff19caad2e2647f25641d087cb599f0819f58ed6b42102632bcb',
  '78db97094b0720428a099f02d8f17a9b4a96a041642da0d02ea45a8ea809fee3',
  '4fe59ec93c8cc8ea2ed3f719908bc11e636d714a3e517156ec703f53026a4ea9',
  'a661cc9f80ba5c1c2002860e2ce5d7bdd81fe5e1a49773c325a76405cbec1c28',
]);

async function fileInfo(file) {
  return lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

async function readDll(file) {
  const entry = await fileInfo(file);
  if (!entry) return null;
  if (!entry.isFile()) throw new Error('DLL не является обычным файлом: ' + file);
  return readFile(file);
}

function isReshadeDll(bytes) {
  return bytes?.subarray(0, 2).toString() === 'MZ' && bytes.includes('ReShadeVersion\0');
}

function isOldCrosshair(bytes) {
  return Boolean(bytes && oldCrosshairDlls.has(createHash('sha256').update(bytes).digest('hex')));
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

// ReShade must load as d3d11.dll: BattlEye blocks a ReShade dxgi.dll. Renames dxgi.dll to d3d11.dll
// on every call, replacing an older ReShade d3d11.dll and parking any other d3d11.dll beside it.
async function renameReshadeToD3d11(directory) {
  const d3d = path.join(directory, 'd3d11.dll');
  const dxgi = path.join(directory, 'dxgi.dll');
  const [d3dBytes, dxgiBytes] = await Promise.all([readDll(d3d), readDll(dxgi)]);
  if (!isReshadeDll(dxgiBytes)) return isReshadeDll(d3dBytes) ? 'already' : 'none';
  if (d3dBytes?.equals(dxgiBytes)) {
    await removeMatching(dxgi, dxgiBytes);
    return 'renamed';
  }
  if (d3dBytes) {
    if (isReshadeDll(d3dBytes)) await removeMatching(d3d, d3dBytes);
    else await moveReshadeDll(d3d, path.join(directory, 'd3d11.dll.fdzl-' + Date.now() + '.bak'), d3dBytes);
  }
  await moveReshadeDll(dxgi, d3d, dxgiBytes);
  return 'renamed';
}

async function hasLegacyCrosshair(directory) {
  for (const name of ['d3d11.dll', 'dxgi.dll', 'fdzl_crosshair.dll']) {
    if (isOldCrosshair(await readDll(path.join(directory, name)))) return true;
  }
  const folder = path.join(directory, 'fdzl');
  return (await fileInfo(folder))?.isDirectory() &&
    isOldCrosshair(await readDll(path.join(folder, 'fdzl_crosshair.dll')));
}

async function removeLegacyCrosshair(directory) {
  if (!directory) return;
  const d3d = path.join(directory, 'd3d11.dll');
  const dxgi = path.join(directory, 'dxgi.dll');
  const backup = path.join(directory, 'fdzl-reshade-backup.dll');
  const [d3dBytes, dxgiBytes, saved] = await Promise.all([d3d, dxgi, backup].map(readDll));
  const hasHook = isOldCrosshair(d3dBytes);
  const hasDxgiHook = isOldCrosshair(dxgiBytes);
  if (saved && !d3dBytes?.equals(saved)) {
    if (d3dBytes && !hasHook) throw new Error('Не удалось вернуть ReShade: файл ' + d3d + ' уже занят. Резервная копия: ' + backup);
    if (saved.subarray(0, 2).toString() !== 'MZ') throw new Error('Резервный файл не распознан: ' + backup);
    if (hasHook) await removeMatching(d3d, d3dBytes);
    await copyVerified(backup, d3d, saved);
  } else if (hasHook && !saved) {
    await removeMatching(d3d, d3dBytes);
  }
  if (saved) await removeMatching(backup, saved);
  if (hasDxgiHook) await removeMatching(dxgi, dxgiBytes);

  // Remove any leftover FDZL injection files by name. They are uniquely FDZL-named,
  // so deleting them is safe and clears old Hooks installs regardless of DLL version.
  for (const location of [directory, path.join(directory, 'fdzl')]) {
    const folder = await fileInfo(location);
    if (location !== directory && !folder?.isDirectory()) continue;
    for (const name of ['fdzl_crosshair.dll', 'fdzl_crosshair.json', 'fdzl_inject.exe']) {
      const file = path.join(location, name);
      if ((await fileInfo(file))?.isFile()) await rm(file, { force: true });
    }
  }
}

module.exports = { readDll, isReshadeDll, moveReshadeDll, renameReshadeToD3d11, hasLegacyCrosshair, removeLegacyCrosshair };
