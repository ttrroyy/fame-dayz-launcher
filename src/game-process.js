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

function isDayzProcess(pid) {
  return processes().some(process => process.pid === pid && process.name === gameImage);
}

function dayzPids() {
  return new Set(processes().map(process => process.pid));
}

function dayzGamePid() {
  return processes().find(process => process.name === gameImage)?.pid ?? null;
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

async function stopDayz(directory, launching = false) {
  const images = new Map([gameImage, launcherImage].map(name =>
    [name, path.normalize(path.join(directory, name)).toLowerCase()]));
  let stopped = false;
  let attempts = 0;
  let quietPolls = 0;
  // A terminated game stays in the process list until Windows frees its memory. Wait for it
  // instead of reporting that access was denied.
  const ending = new Set();
  let deadline = Infinity;
  // The launcher can hand off to the game between two process snapshots; BattlEye may take
  // several seconds to spawn dayz_x64 after DayZ_BE launches, so wait longer when stopping a launch.
  const requiredQuietPolls = launching ? 60 : 7;
  while (attempts < 8 && Date.now() < deadline) {
    let remaining = false;
    let denied = false;
    const found = processes().sort((a, b) => Number(a.name !== launcherImage) - Number(b.name !== launcherImage));
    for (const game of found) {
      const result = stopOne(game, images.get(game.name));
      if (result === 'other') continue;
      if (result === 'terminated' && !ending.has(game.pid)) {
        ending.add(game.pid);
        deadline = Date.now() + 15_000;
      }
      stopped ||= result === 'terminated';
      denied ||= !ending.has(game.pid);
      remaining = true;
    }
    if (remaining) {
      if (denied) attempts++;
      quietPolls = 0;
    } else {
      deadline = Infinity;
      if (!launching && !stopped || ++quietPolls >= requiredQuietPolls) return stopped;
    }
    await sleep(100);
  }
  throw new Error('Windows не завершила один из процессов DayZ. Если игра запущена от администратора, откройте FDZL с теми же правами.');
}

module.exports = { dayzIsRunning, isDayzProcess, dayzPids, dayzGamePid, stopDayz };
