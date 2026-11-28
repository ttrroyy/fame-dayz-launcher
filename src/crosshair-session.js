const { randomUUID } = require('node:crypto');
const { lstat, rename, rm, writeFile } = require('node:fs/promises');

function crosshairSession(design, enabled) {
  return {
    native: enabled && design.mode !== 'overlay' ? design.mode : null,
    overlay: enabled && design.mode === 'overlay' ? design : null,
  };
}

function changeCrosshairSession(active, desired, enabled) {
  return {
    native: active.native,
    overlay: active.native || !enabled ? null : desired.overlay || active.overlay,
  };
}

function overlayDesign(design, enabled, session) {
  if (!enabled || design.mode !== 'overlay' || session?.native) return null;
  const current = session ? session.overlay : design;
  return current?.mode === 'overlay' ? current : null;
}

async function replaceCrosshairFile(target, content) {
  const entry = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry && !entry.isFile()) throw new Error('Не удалось обновить файл прицела: ' + target);
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

module.exports = { crosshairSession, changeCrosshairSession, overlayDesign, replaceCrosshairFile };
