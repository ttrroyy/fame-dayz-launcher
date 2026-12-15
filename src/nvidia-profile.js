// NVIDIA Driver Settings (DRS). No game process access. Only the existing DayZ profile is writable.
const path = require('node:path');
const { existsSync } = require('node:fs');
const ids = { latency: 0x0005f543, ultra: 0x10835000, queue: 0x007ba09e, smooth: 0xb0d384c0, apis: 0xb0cc0875 };
const unavailable = { available: false, smoothAvailable: false, latency: 0, smooth: false };

function smoothSupported(gpu, driver, present, apis) {
  const series = /GeForce RTX (40|50)\d\d\b/iu.exec(gpu)?.[1];
  return Boolean(series && driver >= (series === '40' ? 58108 : 57216) && present && (apis & 2));
}

function versioned(size) {
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32LE(size | 0x10000);
  return buffer;
}

// NVDRS_SETTING_V1, packed at 4 bytes, two 4100-byte value unions.
const settingSize = 12320;
const settingId = 4100;
const currentValue = 8220;
function check(status) {
  if (status !== 0) throw new Error('NVAPI ' + status);
}

let native;
function loadApi() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('NVIDIA unavailable');
  const k = require('koffi');
  const system = path.join(process.env.SystemRoot, 'System32');
  const dll = k.load(path.join(system, 'nvapi64.dll'));
  const query = dll.func('void *nvapi_QueryInterface(uint32_t)');
  const ptr = 'void *', u32 = 'uint32_t';
  const bind = (id, ...args) => {
    const address = query(id);
    if (!address) throw new Error('NVAPI function unavailable');
    const signature = k.proto('int', args);
    return (...values) => k.call(address, signature, ...values);
  };
  const registry = k.load(path.join(system, 'advapi32.dll'));
  const readRegistry = registry.func('int RegGetValueW(uintptr_t, str16, str16, uint32_t, void *, void *, void *)');
  function presentInstalled() {
    const data = Buffer.alloc(4096);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    const status = readRegistry(0xffffffff80000002n, 'SYSTEM\\CurrentControlSet\\Services\\nvlddmkm',
      'ImagePath', 0x10000006, null, data, size);
    if (status) return false;
    const match = /\\FileRepository\\([\w.-]+)\\nvlddmkm\.sys$/iu.exec(data.toString('utf16le').split('\0')[0]);
    return Boolean(match && existsSync(path.join(system, 'DriverStore', 'FileRepository', match[1], 'NvPresent64.dll')));
  }
  const init = bind(0x0150e828);
  const unload = bind(0xd22bdd7e);
  return function session(callback) {
    check(init());
    let session;
    try {
      const version = Buffer.alloc(4);
      check(bind(0x2926aaad, ptr, ptr)(version, Buffer.alloc(64)));
      const driver = version.readUInt32LE();
      const devices = Buffer.alloc(64 * 8);
      const count = Buffer.alloc(4);
      check(bind(0xe5ac921f, ptr, ptr)(devices, count));
      if (!count.readUInt32LE() || driver < 43602) throw new Error('Unsupported driver');
      const name = Buffer.alloc(64);
      check(bind(0xceee8e9f, ptr, ptr)(k.decode(devices, ptr), name));
      const gpu = name.toString().split('\0')[0];
      if (!/GeForce/i.test(gpu)) throw new Error('Unsupported GPU');
      const handle = Buffer.alloc(8);
      check(bind(0x0694d52e, ptr)(handle));
      session = k.decode(handle, ptr);
      check(bind(0x375dbd6b, ptr)(session));
      const app = versioned(12296);
      check(bind(0xeee566b2, ptr, 'str16', ptr, ptr)(session, 'DayZ_x64.exe', handle, app));
      const profile = k.decode(handle, ptr);
      const info = versioned(4116);
      check(bind(0x61cd6fd6, ptr, ptr, ptr)(session, profile, info));
      if (!profile || !info.readUInt32LE(4108) ||
          app.toString('utf16le', 8, 4104).split('\0')[0].toLowerCase() !== 'dayz_x64.exe') {
        throw new Error('No DayZ profile');
      }
      // Extended DRS entry points expose the driver settings used by the NVIDIA UI.
      const get = bind(0xea99498d, ptr, ptr, u32, ptr, ptr);
      const set = bind(0x8a2cf5f5, ptr, ptr, ptr, u32, u32);
      function read(key) {
        const data = versioned(settingSize);
        const status = get(session, profile, ids[key], data, Buffer.alloc(4));
        if (status === -160) return null;
        check(status);
        if (data.readUInt32LE(4104) !== 0) throw new Error('Unexpected DRS type');
        return { value: data.readUInt32LE(currentValue),
          local: data.readUInt32LE(4108) === 0 && data.readUInt32LE(4112) === 0 };
      }
      function stage(key, value) {
        const data = versioned(settingSize);
        data.writeUInt32LE(ids[key], settingId);
        data.writeUInt32LE(value, currentValue);
        check(set(session, profile, data, 0, 0));
      }
      return callback({ gpu, driver, present: presentInstalled(), read, stage,
        commit: () => check(bind(0xfcbc7e14, ptr)(session)) });
    } finally {
      try { if (session) bind(0xdad9cff8, ptr)(session); }
      finally { unload(); }
    }
  };
}

function withDriver(callback) {
  native ??= loadApi();
  return native(callback);
}

function inspect(api) {
  const mode = api.read('latency');
  const queue = api.read('queue');
  const ultra = api.read('ultra');
  if (!queue || (mode && mode.value > 2) || (ultra && ultra.value > 1)) throw new Error('Latency unavailable');
  const smooth = api.read('smooth');
  const apis = api.read('apis')?.value ?? 7;
  const smoothAvailable = smoothSupported(api.gpu, api.driver, api.present, apis) && (smooth?.value ?? 0) <= 1;
  const enabled = smoothAvailable && smooth?.value === 1;
  const latency = mode?.value ?? (ultra?.value ? 2 : Number(queue.value === 1));
  return { available: true, smoothAvailable, latency: enabled ? 2 : latency, smooth: enabled,
    localLatency: Boolean(mode?.local || ultra?.local || queue.local), localSmooth: Boolean(smooth?.local) };
}

function createProfile(run = withDriver) {
  function read() {
    try {
      return run(api => {
        const state = inspect(api);
        // Probe unset entries only in this disposable session. It is never committed.
        for (const key of ['latency', 'ultra']) {
          if (!api.read(key)) {
            api.stage(key, 1);
            verify(api, { [key]: 1 });
          }
        }
        if (state.smoothAvailable && !api.read('smooth')) {
          try {
            api.stage('smooth', 1);
            verify(api, { smooth: 1 });
          } catch { state.smoothAvailable = false; }
        }
        return state;
      });
    }
    catch { return unavailable; }
  }

  function apply(choice, restore = false) {
    if (![0, 1, 2].includes(choice?.latency) || typeof choice?.smooth !== 'boolean') throw new Error('nvidiaFailed');
    try {
      const changes = run(api => {
        const state = inspect(api);
        if (choice.smooth && !state.smoothAvailable) throw new Error('Smooth Motion unavailable');
        const smooth = restore && state.localSmooth ? state.smooth : choice.smooth;
        const latency = smooth ? 2 : choice.latency;
        const values = {};
        if (!restore || !state.localLatency || (smooth && state.latency !== 2)) {
          values.latency = latency;
          values.ultra = Number(latency === 2);
          values.queue = Number(latency !== 0);
        }
        if (state.smoothAvailable && (!restore || !state.localSmooth)) values.smooth = Number(smooth);
        if (!Object.keys(values).length) return null;
        for (const [key, value] of Object.entries(values)) api.stage(key, value);
        verify(api, values);
        api.commit();
        return values;
      });
      if (changes) run(api => verify(api, changes));
    } catch { throw new Error('nvidiaFailed'); }
  }

  function verify(api, values) {
    for (const [key, expected] of Object.entries(values)) {
      const actual = api.read(key);
      if (!actual?.local || actual.value !== expected) throw new Error('DRS verification failed');
    }
  }

  return { read, apply, restore(choice) {
    if (!choice) return;
    try { apply(choice, true); } catch { /* Keep saved preferences while the driver is unavailable. */ }
  } };
}

module.exports = { createProfile, smoothSupported };
