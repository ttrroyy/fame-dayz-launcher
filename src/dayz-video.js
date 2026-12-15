const { randomUUID } = require('node:crypto');
const { mkdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { dirname } = require('node:path');

function videoSettings(output, { width, height }) {
  const windowed = output === 'windowed';
  const keys = { Windowed: Number(windowed), WindowedMode: windowed ? 3 : 0,
    Resolution_W: width, Resolution_H: height, Render_W: width, Render_H: height };
  if (windowed) Object.assign(keys, { WinX: 0, WinY: 0, WindowWidth: width, WindowHeight: height });
  return keys;
}

function settingPattern(key) {
  return new RegExp(`^(\\xEF\\xBB\\xBF)?([ \\t]*${key}[ \\t]*=[ \\t]*)([^;\\r\\n]*);`, 'gimu');
}

function configWithSettings(text, keys) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  for (const [key, value] of Object.entries(keys)) {
    const setting = settingPattern(key);
    if (setting.test(text)) text = text.replace(setting, (_, bom, prefix) => (bom ?? '') + prefix + value + ';');
    else text += (text && !text.endsWith('\n') ? eol : '') + key + '=' + value + ';' + eol;
  }
  return text;
}

function videoConfig(text, output, mode) {
  return configWithSettings(text, videoSettings(output, mode));
}

function restoreVideoSettings(current, original, overrides) {
  for (const [key, applied] of Object.entries(overrides)) {
    const pattern = settingPattern(key);
    const old = [...original.matchAll(pattern)].at(-1)?.[3];
    if (old?.trim() === String(applied)) continue;
    if (old === undefined) {
      // Remove only a full setting line, keeping comments and other game changes.
      const line = new RegExp(pattern.source + '[ \\t]*(?:\\r?\\n|$)', pattern.flags);
      current = current.replace(line, (match, bom, _prefix, value) =>
        value.trim() === String(applied) ? (bom ?? '') : match);
    } else {
      current = current.replace(pattern, (match, bom, prefix, value) =>
        value.trim() === String(applied) ? (bom ?? '') + prefix + old + ';' : match);
    }
  }
  return current;
}

async function replace(file, text) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tmp, text, { encoding: 'latin1', flag: 'wx' });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function prepareGameVideo(file, output, mode) {
  const original = await readFile(file, 'latin1').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const overrides = videoSettings(output, mode);
  if (original === null) {
    // No DayZ.cfg yet: create it with the requested settings instead of forcing a first game run.
    // Keep it afterwards (no restore) so DayZ reads these values and only expands the file.
    await mkdir(dirname(file), { recursive: true });
    await replace(file, configWithSettings('', overrides));
    return async () => {};
  }
  const updated = configWithSettings(original, overrides);
  if (updated === original) return async () => {};
  await replace(file, updated);
  return async () => {
    const current = await readFile(file, 'latin1').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (current === null) return;
    const restored = current === updated ? original : restoreVideoSettings(current, original, overrides);
    if (restored !== current) await replace(file, restored);
  };
}

module.exports = { videoConfig, prepareGameVideo };
