const koffi = require('koffi');

function windowsArgument(value) {
  return '"' + value.replace(/(\\*)"/gu, '$1$1\\"').replace(/\\+$/gu, '$&$&') + '"';
}

function launchElevated(file, args, cwd, onExit) {
  const shell = koffi.load('shell32.dll');
  const kernel = koffi.load('kernel32.dll');
  const Info = koffi.struct({
    size: 'uint32_t', mask: 'uint32_t', window: 'void *', verb: 'str16', file: 'str16',
    parameters: 'str16', directory: 'str16', show: 'int', instance: 'void *', idList: 'void *',
    className: 'str16', classKey: 'void *', hotkey: 'uint32_t', monitor: 'void *', process: 'void *',
  });
  const execute = shell.func('ShellExecuteExW', 'bool', [koffi.inout(koffi.pointer(Info))]);
  const wait = kernel.func('uint32_t WaitForSingleObject(void *, uint32_t)');
  const close = kernel.func('bool CloseHandle(void *)');
  const info = {
    size: koffi.sizeof(Info), mask: 0x140, verb: 'runas', file,
    parameters: args.map(windowsArgument).join(' '), directory: cwd, show: 1,
  };
  return new Promise((resolve, reject) => execute.async(info, (error, result) => {
    if (error || !result || !info.process) {
      reject(new Error('Windows не запустила DayZ с правами администратора.'));
      return;
    }
    const timer = setInterval(() => {
      if (wait(info.process, 0) === 258) return;
      clearInterval(timer);
      close(info.process);
      onExit();
    }, 1000);
    timer.unref();
    resolve();
  }));
}

module.exports = { launchElevated, windowsArgument };
