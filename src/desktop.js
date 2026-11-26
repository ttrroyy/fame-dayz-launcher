const koffi = require('koffi');
const user = koffi.load('user32.dll');
const kernel = koffi.load('kernel32.dll');
const shell = koffi.load('shell32.dll');
const enumModes = user.func('bool EnumDisplaySettingsExW(str16, uint32_t, void *, uint32_t)');
const changeMode = user.func('int32_t ChangeDisplaySettingsExW(str16, void *, void *, uint32_t, void *)');
const foreground = user.func('void *GetForegroundWindow()');
const windowPid = user.func('uint32_t GetWindowThreadProcessId(void *, void *)');
const clientRect = user.func('bool GetClientRect(void *, void *)');
const clientToScreen = user.func('bool ClientToScreen(void *, void *)');
const getStyle = user.func('int32_t GetWindowLongW(void *, int32_t)');
const setStyle = user.func('int32_t SetWindowLongW(void *, int32_t, int32_t)');
const placeWindow = user.func('bool SetWindowPos(void *, void *, int32_t, int32_t, int32_t, int32_t, uint32_t)');
const windowRect = user.func('bool GetWindowRect(void *, void *)');
const pingWindow = user.func('intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, void *)');
const openProcess = kernel.func('void *OpenProcess(uint32_t, bool, uint32_t)');
const imageName = kernel.func('bool QueryFullProcessImageNameW(void *, uint32_t, void *, void *)');
const closeHandle = kernel.func('bool CloseHandle(void *)');
const isAdmin = shell.func('bool IsUserAnAdmin()');
const enumWindows = user.func('bool EnumWindows(void *, void *)');
const windowText = user.func('int32_t GetWindowTextW(void *, void *, int32_t)');
const windowVisible = user.func('bool IsWindowVisible(void *)');
const sendMsg = user.func('intptr_t SendMessageW(void *, uint32_t, uintptr_t, intptr_t)');
const enumProc = koffi.proto('bool EnumWindowsProc(void *, void *)');

function modeAt(index) {
  // DEVMODEW, without driver-private data.
  const mode = Buffer.alloc(220);
  mode.writeUInt16LE(mode.length, 68);
  if (!enumModes(null, index, mode, 0)) return null;
  return { width: mode.readUInt32LE(172), height: mode.readUInt32LE(176), hz: mode.readUInt32LE(184), mode };
}

function modes() {
  const unique = new Map();
  for (let index = 0; index < 10000; index++) {
    const entry = modeAt(index);
    if (!entry) break;
    if (entry.mode.readUInt32LE(168) < 32 || !entry.width || !entry.height) continue;
    const key = entry.width + 'x' + entry.height;
    const previous = unique.get(key);
    if (!previous || entry.hz > previous.hz) unique.set(key, { ...entry, key });
  }
  return unique;
}

function displayChoices() {
  const current = modeAt(0xffffffff);
  return {
    current: current ? current.width + 'x' + current.height : '',
    sizes: [...modes().values()].map(({ key, width, height }) => ({ key, width, height }))
      .sort((a, b) => b.width - a.width || b.height - a.height),
  };
}

function resolveMode(key) {
  const mode = modes().get(key);
  if (!mode) throw new Error('Выбранное разрешение недоступно в Windows.');
  return mode;
}

function switchMode(target) {
  const original = modeAt(0xffffffff);
  if (!original) throw new Error('Не удалось прочитать текущий режим экрана.');
  if (original.width === target.width && original.height === target.height) return () => {};
  if (changeMode(null, target.mode, null, 2, null) !== 0 || changeMode(null, target.mode, null, 4, null) !== 0) {
    throw new Error('Windows отклонила временную смену разрешения.');
  }
  return () => {
    const current = modeAt(0xffffffff);
    if (current?.width === target.width && current.height === target.height &&
        changeMode(null, original.mode, null, 0, null) !== 0) {
      console.warn('FDZL could not restore the previous display mode.');
    }
  };
}

let lastPid;
let lastWasDayZ = false;
function foregroundDayz() {
  const hwnd = foreground();
  if (!hwnd) return null;
  const pid = Buffer.alloc(4);
  if (!windowPid(hwnd, pid)) return null;
  const id = pid.readUInt32LE();
  if (id !== lastPid) {
    lastPid = id;
    lastWasDayZ = false;
    const process = openProcess(0x1000, false, id);
    if (process) {
      try {
        const value = Buffer.alloc(65536);
        const count = Buffer.alloc(4);
        count.writeUInt32LE(value.length / 2);
        if (imageName(process, 0, value, count)) {
          lastWasDayZ = /(?:^|[\\/])DayZ_x64\.exe$/iu.test(value.toString('utf16le', 0, count.readUInt32LE() * 2));
        }
      } finally {
        closeHandle(process);
      }
    }
  }
  return lastWasDayZ ? hwnd : null;
}

function dayzCenter() {
  const hwnd = foregroundDayz();
  if (!hwnd) return null;
  const rect = Buffer.alloc(16);
  if (!clientRect(hwnd, rect) || !rect.readInt32LE(8) || !rect.readInt32LE(12)) return null;
  const point = Buffer.alloc(8);
  if (!clientToScreen(hwnd, point)) return null;
  return {
    x: point.readInt32LE() + Math.floor(rect.readInt32LE(8) / 2),
    y: point.readInt32LE(4) + Math.floor(rect.readInt32LE(12) / 2),
  };
}

async function fitDayzWindow(width, height) {
  const hwnd = foregroundDayz();
  if (!hwnd || !pingWindow(hwnd, 0, 0, 0, 0x22, 30, Buffer.alloc(8))) return false;
  const style = getStyle(hwnd, -16);
  const borderless = style & ~0x00c40000;
  const bounds = Buffer.alloc(16);
  if (style === borderless && windowRect(hwnd, bounds) && bounds.readInt32LE(0) === 0 &&
      bounds.readInt32LE(4) === 0 && bounds.readInt32LE(8) === width && bounds.readInt32LE(12) === height) return true;
  if (style !== borderless) {
    const updated = await new Promise(resolve => setStyle.async(hwnd, -16, borderless,
      (error, result) => resolve(!error && result !== 0)));
    if (!updated) return false;
  }
  placeWindow(hwnd, null, 0, 0, width, height, 0x4034);
  return false;
}

function dismissBattleyeDialog() {
  const WM_COMMAND = 0x0111;
  const IDOK = 1;
  const buffer = Buffer.alloc(1024);
  let dismissed = false;
  const callback = koffi.register((hwnd) => {
    if (dismissed || !windowVisible(hwnd)) return true;
    const length = windowText(hwnd, buffer, 512);
    if (length > 0 && /battl?eye/iu.test(buffer.toString('utf16le', 0, length * 2))) {
      sendMsg(hwnd, WM_COMMAND, IDOK, 0);
      dismissed = true;
      return false;
    }
    return true;
  }, koffi.pointer(enumProc));
  try {
    enumWindows(callback, null);
  } catch {
    // A transient Win32 error must not abort the launch.
  } finally {
    koffi.unregister(callback);
  }
  return dismissed;
}

module.exports = { displayChoices, resolveMode, switchMode, dayzCenter, fitDayzWindow, isAdmin, dismissBattleyeDialog };
