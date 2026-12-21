const { randomUUID } = require('node:crypto');
const { readFile, rename, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');

const inputSection = /^(\uFEFF?[ \t]*\[INPUT\][^\r\n]*(?:\r?\n|$))((?:(?![ \t]*\[)[^\r\n]*(?:\r?\n|$))*)/imu;
const overlayKey = /^([ \t]*KeyOverlay[ \t]*=[ \t]*)[^\r\n]*/gimu;

function updateKey(text, key) {
  const newline = text.includes('\r\n') || !text.includes('\n') ? '\r\n' : '\n';
  const line = 'KeyOverlay=' + key + ',0,0,0';
  if (!inputSection.test(text)) {
    const separator = text && text !== '\uFEFF' && !text.endsWith('\n') ? newline : '';
    return text + separator + '[INPUT]' + newline + line + newline;
  }
  return text.replace(inputSection, (_, header, body) => {
    if (/^[ \t]*KeyOverlay[ \t]*=/imu.test(body)) {
      return header + body.replace(overlayKey, (_, prefix) => prefix + key + ',0,0,0');
    }
    return header + (header.endsWith('\n') ? '' : newline) + line + newline + body;
  });
}

async function readConfig(file) {
  const bytes = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  return bytes === null ? null : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

async function readHotkey(directory) {
  if (!directory) return 36;
  const text = await readConfig(path.join(directory, 'ReShade.ini'));
  const value = text?.match(inputSection)?.[2]?.match(/^[ \t]*KeyOverlay[ \t]*=[ \t]*(\d+)/imu)?.[1];
  return value === undefined ? 36 : Number(value);
}

async function writeConfig(file, text) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

async function writeHotkey(directory, key) {
  if (!Number.isInteger(key) || key < 8 || key > 254) throw new Error('Некорректная клавиша ReShade.');
  const file = path.join(directory, 'ReShade.ini');
  const previous = await readConfig(file);
  const next = updateKey(previous ?? '', key);
  if (next === previous) return;
  await writeConfig(file, next);
  return () => previous === null ? rm(file, { force: true }) : writeConfig(file, previous);
}

// A reinstalled ReShade comes with its own ReShade.ini and the default key: put the saved one back.
// The file is left alone when the key already matches, so modifiers chosen in ReShade survive.
async function restoreHotkey(directory, key) {
  const text = await readConfig(path.join(directory, 'ReShade.ini'));
  const saved = text?.match(inputSection)?.[2]?.match(/^[ \t]*KeyOverlay[ \t]*=[ \t]*(\d+)/imu)?.[1];
  if (saved !== undefined && Number(saved) === key) return false;
  await writeHotkey(directory, key);
  return true;
}

module.exports = { readHotkey, writeHotkey, restoreHotkey };
