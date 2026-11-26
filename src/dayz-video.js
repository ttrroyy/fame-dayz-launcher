const { randomUUID } = require('node:crypto');
const { readFile, rename, rm, writeFile } = require('node:fs/promises');

function videoConfig(text, output, { width, height }) {
  const windowed = output === 'windowed';
  const keys = { Windowed: Number(windowed), WindowedMode: windowed ? 3 : 0,
    Resolution_W: width, Resolution_H: height, Render_W: width, Render_H: height };
  if (windowed) Object.assign(keys, { WinX: 0, WinY: 0, WindowWidth: width, WindowHeight: height });
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  for (const [key, value] of Object.entries(keys)) {
    const setting = new RegExp(`^([ \\t]*${key}[ \\t]*=[ \\t]*)[^;\\r\\n]*;`, 'gimu');
    if (setting.test(text)) text = text.replace(setting, (_, prefix) => prefix + value + ';');
    else text += (text && !text.endsWith('\n') ? eol : '') + key + '=' + value + ';' + eol;
  }
  return text;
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
    if (error.code === 'ENOENT') throw new Error('DayZ ещё не создала DayZ.cfg. Запустите игру один раз с обычными настройками.');
    throw error;
  });
  const updated = videoConfig(original, output, mode);
  if (updated === original) return async () => {};
  await replace(file, updated);
  return async () => {
    if (await readFile(file, 'latin1') === updated) await replace(file, original);
  };
}

module.exports = { videoConfig, prepareGameVideo };
