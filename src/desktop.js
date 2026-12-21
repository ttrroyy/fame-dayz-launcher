const koffi = require('koffi');
const { isDayzProcess, dayzPids } = require('./game-process');
const user = koffi.load('user32.dll');
const shell = koffi.load('shell32.dll');
const enumModes = user.func('bool EnumDisplaySettingsExW(str16, uint32_t, void *, uint32_t)');
const changeMode = user.func('int32_t ChangeDisplaySettingsExW(str16, void *, void *, uint32_t, void *)');
const foreground = user.func('void *GetForegroundWindow()');
const setForeground = user.func('bool SetForegroundWindow(void *hwnd)');
const windowPid = user.func('uint32_t GetWindowThreadProcessId(void *, void *)');
const clientRect = user.func('bool GetClientRect(void *, void *)');
const clientToScreen = user.func('bool ClientToScreen(void *, void *)');
const setDpiContext = user.func('intptr_t SetThreadDpiAwarenessContext(intptr_t)');
const isMinimized = user.func('int32_t IsIconic(void *)');
const getStyle = user.func('int32_t GetWindowLongW(void *, int32_t)');
const setStyle = user.func('int32_t SetWindowLongW(void *, int32_t, int32_t)');
const placeWindow = user.func('bool SetWindowPos(void *, void *, int32_t, int32_t, int32_t, int32_t, uint32_t)');
const windowRect = user.func('bool GetWindowRect(void *, void *)');
const placeOverlayWindow = user.func('int32_t SetWindowPos(void *, intptr_t, int32_t, int32_t, int32_t, int32_t, uint32_t)');
const pingWindow = user.func('intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, void *)');
const isAdmin = shell.func('bool IsUserAnAdmin()');
const queryNotificationState = shell.func('int32_t SHQueryUserNotificationState(void *)');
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
  // Keep the display position/orientation from Windows, not the enumerated mode.
  const requested = Buffer.from(target.mode);
  requested.writeUInt32LE(0x005c0000, 72); // BPP, width, height, refresh rate.
  // CDS_TEST (2) then a dynamic change (0, not CDS_FULLSCREEN 4): the mode must persist after the
  // launcher exits so a running game keeps it and does not crash; FDZL restores it itself.
  if (changeMode(null, requested, null, 2, null) !== 0 || changeMode(null, requested, null, 0, null) !== 0) {
    throw new Error('Windows отклонила смену разрешения.');
  }
  const applied = modeAt(0xffffffff) ?? target;
  return () => {
    const current = modeAt(0xffffffff);
    if (current?.width === applied.width && current.height === applied.height && current.hz === applied.hz &&
        changeMode(null, original.mode, null, 0, null) !== 0) {
      console.warn('FDZL could not restore the previous display mode.');
    }
  };
}

let lastPid;
let lastWasDayZ = false;
let nextProcessCheck = 0;
function foregroundDayz() {
  const hwnd = foreground();
  if (!hwnd) return null;
  const pid = Buffer.alloc(4);
  if (!windowPid(hwnd, pid)) return null;
  const id = pid.readUInt32LE();
  const now = Date.now();
  if (id !== lastPid || now >= nextProcessCheck) {
    lastPid = id;
    nextProcessCheck = now + 750;
    try { lastWasDayZ = isDayzProcess(id); }
    catch { lastWasDayZ = false; }
  }
  return lastWasDayZ ? hwnd : null;
}

function dayzCenter() {
  const hwnd = foregroundDayz();
  if (!hwnd || isMinimized(hwnd)) return null;
  const previous = setDpiContext(-4); // Per-monitor V2; both windows use physical coordinates.
  try { return clientCenter(hwnd); }
  finally { if (previous) setDpiContext(previous); }
}

function killfeedGame() {
  const hwnd = foregroundDayz();
  if (!hwnd || isMinimized(hwnd)) return null;
  const previous = setDpiContext(-4);
  try {
    const center = clientCenter(hwnd, true);
    if (!center) return null;
    const owner = center.pid;
    return { ...center, focus: () => setForeground(hwnd), stillOpen() {
      const pid = Buffer.alloc(4);
      return Boolean(windowPid(hwnd, pid)) && pid.readUInt32LE() === owner;
    } };
  } finally { if (previous) setDpiContext(previous); }
}

function clientCenter(hwnd, includeBounds = false) {
  const rect = Buffer.alloc(16);
  if (!clientRect(hwnd, rect)) return null;
  const width = rect.readInt32LE(8);
  const height = rect.readInt32LE(12);
  if (width <= 0 || height <= 0) return null;
  const point = Buffer.alloc(8);
  if (!clientToScreen(hwnd, point)) return null;
  const x = point.readInt32LE(), y = point.readInt32LE();
  const center = { x: x + width / 2, y: y + height / 2, pid: lastPid };
  if (includeBounds) center.client = { x, y, width, height };
  return center;
}

function exclusiveDirect3D() {
  const state = Buffer.alloc(4);
  return queryNotificationState(state) === 0 && state.readInt32LE() === 3; // QUNS_RUNNING_D3D_FULL_SCREEN
}

function raiseOverlay(handle) {
  const hwnd = koffi.decode(handle, 'void *');
  // HWND_TOPMOST, preserve size, position, focus and owner order.
  return hwnd && Boolean(placeOverlayWindow(hwnd, -1, 0, 0, 0, 0, 0x0213));
}

function positionOverlay(handle, center, raise) {
  const previous = setDpiContext(-4);
  try { return placeOverlay(handle, center, raise); }
  finally { if (previous) setDpiContext(previous); }
}

function placeOverlay(handle, center, raise) {
  const hwnd = koffi.decode(handle, 'void *');
  const bounds = Buffer.alloc(16);
  if (!hwnd || !windowRect(hwnd, bounds)) return false;
  const left = bounds.readInt32LE(0);
  const top = bounds.readInt32LE(4);
  const x = Math.round(center.x - (bounds.readInt32LE(8) - left) / 2);
  const y = Math.round(center.y - (bounds.readInt32LE(12) - top) / 2);
  if (!raise && x === left && y === top) return true;
  // HWND_TOPMOST; do not resize, activate, or reorder the owner.
  return Boolean(placeOverlayWindow(hwnd, -1, x, y, 0, 0, 0x0211));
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
  // Only windows of DayZ itself: a browser tab or a folder can also have BattlEye in its title.
  const owners = dayzPids();
  const pid = Buffer.alloc(4);
  const callback = koffi.register((hwnd) => {
    if (dismissed || !windowVisible(hwnd)) return true;
    const length = windowText(hwnd, buffer, 512);
    if (length > 0 && /battl?eye/iu.test(buffer.toString('utf16le', 0, length * 2)) &&
        windowPid(hwnd, pid) && owners.has(pid.readUInt32LE())) {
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

module.exports = { displayChoices, resolveMode, switchMode, dayzCenter, killfeedGame, exclusiveDirect3D, positionOverlay, raiseOverlay,
  fitDayzWindow, isAdmin, dismissBattleyeDialog };
