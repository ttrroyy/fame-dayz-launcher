const { windowsArgument } = require('./admin');

function environmentBlock(environment) {
  const entries = Object.entries(environment).filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.toUpperCase() < b.toUpperCase() ? -1 : 1);
  return Buffer.from(entries.map(([key, value]) => key + '=' + value + '\0').join('') + '\0', 'utf16le');
}

// An elevated launcher passes its administrator token to every child process. Start the program with
// the token of the desktop shell instead, so it gets the normal rights of the signed-in user.
function launchUnelevated(file, args, cwd, { hide = false } = {}) {
  const koffi = require('koffi');
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const security = koffi.load('advapi32.dll');
  const shellWindow = user.func('void *GetShellWindow()');
  const windowPid = user.func('uint32_t GetWindowThreadProcessId(void *, void *)');
  const openProcess = kernel.func('intptr_t OpenProcess(uint32_t, int32_t, uint32_t)');
  const close = kernel.func('int32_t CloseHandle(intptr_t)');
  const lastError = kernel.func('uint32_t GetLastError()');
  const openToken = security.func('int32_t OpenProcessToken(intptr_t, uint32_t, void *)');
  const duplicateToken = security.func('int32_t DuplicateTokenEx(intptr_t, uint32_t, void *, int32_t, int32_t, void *)');
  const createProcess = security.func('int32_t CreateProcessWithTokenW(intptr_t, uint32_t, str16, void *, uint32_t, void *, str16, void *, void *)');

  const handles = [];
  const keep = handle => { handles.push(handle); return handle; };
  const check = (result, step) => {
    if (result) return result;
    throw new Error('Windows не запустила программу без прав администратора. ' + step + ': ' + lastError());
  };
  try {
    const pid = Buffer.alloc(4);
    const shell = shellWindow();
    if (!shell || !windowPid(shell, pid)) {
      throw new Error('Не найден рабочий стол Windows (explorer.exe), поэтому нельзя запустить программу без прав администратора.');
    }
    const process_ = keep(check(openProcess(0x1000, 0, pid.readUInt32LE()), 'OpenProcess'));
    const handle = Buffer.alloc(8);
    check(openToken(process_, 0x0002, handle), 'OpenProcessToken'); // TOKEN_DUPLICATE
    const shellToken = keep(handle.readBigInt64LE());
    // ASSIGN_PRIMARY | DUPLICATE | QUERY | ADJUST_DEFAULT | ADJUST_SESSIONID
    check(duplicateToken(shellToken, 0x018b, null, 2, 1, handle), 'DuplicateTokenEx');
    const token = keep(handle.readBigInt64LE());

    const startup = Buffer.alloc(104); // STARTUPINFOW for Windows x64
    startup.writeUInt32LE(startup.length);
    if (hide) startup.writeUInt32LE(1, 60); // STARTF_USESHOWWINDOW with SW_HIDE
    const created = Buffer.alloc(24); // PROCESS_INFORMATION
    const command = Buffer.from([file, ...args].map(windowsArgument).join(' ') + '\0', 'utf16le');
    // CREATE_UNICODE_ENVIRONMENT; the block carries SteamAppId to the game.
    check(createProcess(token, 0, file, command, 0x400, environmentBlock(process.env), cwd, startup, created),
      'CreateProcessWithTokenW');
    keep(created.readBigInt64LE(0));
    keep(created.readBigInt64LE(8));
    return created.readUInt32LE(16);
  } finally {
    for (const handle of handles) close(handle);
  }
}

module.exports = { launchUnelevated, environmentBlock };
