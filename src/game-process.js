const path = require('node:path');
const koffi = require('koffi');
const { setTimeout: sleep } = require('node:timers/promises');

const kernel = koffi.load('kernel32.dll');
const snapshot = kernel.func('intptr_t CreateToolhelp32Snapshot(uint32_t, uint32_t)');
const first = kernel.func('int32_t Process32FirstW(intptr_t, void *)');
const next = kernel.func('int32_t Process32NextW(intptr_t, void *)');
const closeSnapshot = kernel.func('int32_t CloseHandle(intptr_t)');
const open = kernel.func('void *OpenProcess(uint32_t, int32_t, uint32_t)');
const imageName = kernel.func('int32_t QueryFullProcessImageNameW(void *, uint32_t, void *, void *)');
const terminate = kernel.func('int32_t TerminateProcess(void *, uint32_t)');
const close = kernel.func('int32_t CloseHandle(void *)');
const gameImage = 'dayz_x64.exe';
const launcherImage = 'dayz_be.exe';

function processes() {
  const handle = snapshot(2, 0);
  if (handle === -1 || handle === -1n) throw new Error('Не удалось прочитать список процессов Windows.');
  // PROCESSENTRY32W for Windows x64.
  const entry = Buffer.alloc(568);
  entry.writeUInt32LE(entry.length);
  const result = [];
  try {
    for (let more = first(handle, entry); more; more = next(handle, entry)) {
      const name = entry.toString('utf16le', 44, 564).split('\0')[0].toLowerCase();
      if (name === gameImage || name === launcherImage) result.push({ name, pid: entry.readUInt32LE(8) });
    }
    return result;
  } finally {
    closeSnapshot(handle);
  }
}

async function dayzIsRunning(launcher = false) {
  return processes().some(({ name }) => name === (launcher ? launcherImage : gameImage));
}

function stopOne(process, expected) {
  const handle = open(0x1001, 0, process.pid);
  if (!handle) return 'denied';
  try {
    const file = Buffer.alloc(65536);
    const count = Buffer.alloc(4);
    count.writeUInt32LE(file.length / 2);
    if (!imageName(handle, 0, file, count)) return 'denied';
    const actual = file.toString('utf16le', 0, count.readUInt32LE() * 2);
    if (path.normalize(actual).toLowerCase() !== expected) return 'other';
    return terminate(handle, 1) ? 'terminated' : 'denied';
  } finally {
    close(handle);
  }
}

async function stopDayz(directory) {
  const images = new Map([gameImage, launcherImage].map(name =>
    [name, path.normalize(path.join(directory, name)).toLowerCase()]));
  let stopped = false;
  let remaining = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    remaining = false;
    let gamePending = false;
    const found = processes().sort((a, b) => Number(a.name !== gameImage) - Number(b.name !== gameImage));
    for (const game of found) {
      if (game.name === launcherImage && gamePending) break;
      const result = stopOne(game, images.get(game.name));
      if (result === 'other') continue;
      stopped ||= result === 'terminated';
      remaining = true;
      gamePending ||= game.name === gameImage;
    }
    if (!remaining) return stopped;
    if (attempt < 7) await sleep(100);
  }
  throw new Error('Windows не завершила один из процессов DayZ. Если игра запущена от администратора, откройте FDZL с теми же правами.');
}

module.exports = { dayzIsRunning, stopDayz };
