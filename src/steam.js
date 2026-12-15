const path = require('node:path');
const koffi = require('koffi');
const { setTimeout: delay } = require('node:timers/promises');
const { classify, decodeMods, endpoint, formatVersion, mergeServer, queueSize, referenceTargets, titleKey } = require('./domain');

const APP = 221100;
const PTR = koffi.pointer('void');
const listEvent = koffi.proto('void ListEvent(void *self, void *request, int value)');
const ruleEvent = koffi.proto('void RuleEvent(void *self, void *key, void *value)');
const ruleEnd = koffi.proto('void RuleEnd(void *self)');
const pingEvent = koffi.proto('void PingEvent(void *self, void *details)');
const text = size => koffi.array('char', size, 'String');
const ServerItem = koffi.struct({
  port: 'uint16_t', queryPort: 'uint16_t', ip: 'uint32_t',
  ping: 'int', responded: 'bool', doNotRefresh: 'bool',
  directory: text(32), map: text(32), description: text(64),
  appId: 'uint32_t', players: 'int', slots: 'int', bots: 'int',
  password: 'bool', secure: 'bool', lastPlayed: 'uint32_t', version: 'int',
  name: text(64), tags: text(128),
});

function callbacks(entries) {
  // The MSVC x64 callback objects are a pointer to their virtual method table.
  const slots = entries.map(([type, handler]) => koffi.register(handler, koffi.pointer(type)));
  const table = koffi.alloc(PTR, slots.length);
  const object = koffi.alloc(PTR, 1);
  koffi.encode(table, koffi.array(PTR, slots.length), slots);
  koffi.encode(object, PTR, table);
  return {
    object,
    dispose() {
      for (const slot of slots) koffi.unregister(slot);
      koffi.free(table);
      koffi.free(object);
    },
  };
}

const fromIp = address => [24, 16, 8, 0].map(shift => (address >>> shift) & 255).join('.');
const toIp = ip => ip.split('.').reduce((number, octet) => number * 256 + Number(octet), 0);

function serverRow(details) {
  if (!details) return null;
  const row = koffi.decode(details, ServerItem);
  if (!row.ip || !row.queryPort || !row.port ||
      (row.appId !== APP && row.directory.toLowerCase() !== 'dayz')) return null;
  const ip = fromIp(row.ip);
  return {
    id: endpoint(ip, row.port), ip, port: row.port, queryPort: row.queryPort,
    name: row.name.trim() || ip, map: row.map, version: formatVersion(row.version),
    ping: Math.max(0, row.ping), players: row.players, slots: row.slots, bots: row.bots, password: row.password, queue: queueSize(row.tags),
    pingSource: row.responded && row.ping >= 0 ? 'steam' : undefined,
    time: row.tags.match(/(?:^|,)(\d{1,2}:\d{2})(?:,|$)/u)?.[1] || '',
    firstPerson: Number(String(row.version).slice(0, 3)) >= 130 ? !row.tags.split(',').includes('no3rd') : row.tags.split(',').includes('no3rd'),
    ...classify(row.tags),
  };
}

class Steam {
  constructor(directory) {
    const dll = koffi.load(path.join(directory, 'steam_api64.dll'));
    this.directory = directory;
    this.pump = dll.func('void SteamAPI_RunCallbacks()');
    this.shutdown = dll.func('void SteamAPI_Shutdown()');
    const init = dll.func('bool SteamAPI_Init()');
    const listApi = dll.func('void *SteamAPI_SteamMatchmakingServers_v002()');
    let workshopApi;
    for (let version = 30; version >= 14; version--) {
      try {
        workshopApi = dll.func('void *SteamAPI_SteamUGC_v' + String(version).padStart(3, '0') + '()');
        break;
      } catch {}
    }

    const functions = {
      requestList: 'void *SteamAPI_ISteamMatchmakingServers_RequestInternetServerList(void *, uint32_t, void *, uint32_t, void *)',
      releaseList: 'void SteamAPI_ISteamMatchmakingServers_ReleaseRequest(void *, void *)',
      serverDetail: 'void *SteamAPI_ISteamMatchmakingServers_GetServerDetails(void *, void *, int)',
      requestPing: 'int SteamAPI_ISteamMatchmakingServers_PingServer(void *, uint32_t, uint16_t, void *)',
      requestRules: 'int SteamAPI_ISteamMatchmakingServers_ServerRules(void *, uint32_t, uint16_t, void *)',
      cancelRules: 'void SteamAPI_ISteamMatchmakingServers_CancelServerQuery(void *, int)',
      state: 'uint32_t SteamAPI_ISteamUGC_GetItemState(void *, uint64_t)',
      install: 'bool SteamAPI_ISteamUGC_GetItemInstallInfo(void *, uint64_t, void *, void *, uint32_t, void *)',
      subscribe: 'uint64_t SteamAPI_ISteamUGC_SubscribeItem(void *, uint64_t)',
      download: 'bool SteamAPI_ISteamUGC_DownloadItem(void *, uint64_t, bool)',
      downloadInfo: 'bool SteamAPI_ISteamUGC_GetItemDownloadInfo(void *, uint64_t, void *, void *)',
      subscribedCount: 'uint32_t SteamAPI_ISteamUGC_GetNumSubscribedItems(void *, bool)',
      subscribedItems: 'uint32_t SteamAPI_ISteamUGC_GetSubscribedItems(void *, void *, uint32_t, bool)',
      unsubscribe: 'uint64_t SteamAPI_ISteamUGC_UnsubscribeItem(void *, uint64_t)',
    };
    for (const [name, signature] of Object.entries(functions)) this[name] = dll.func(signature);
    try { this.suspendDownloads = dll.func('void SteamAPI_ISteamUGC_SuspendDownloads(void *, bool)'); } catch {}

    process.env.SteamAppId = String(APP);
    process.env.SteamGameId = String(APP);
    if (!init()) throw new Error('Steamworks недоступен. Запустите Steam и войдите в аккаунт с DayZ.');
    this.matchmaking = listApi();
    this.workshop = workshopApi?.();
    if (!this.matchmaking || !this.workshop) {
      this.shutdown();
      throw new Error('Steam не предоставил каталог серверов или Workshop. Перезапустите Steam.');
    }
    this.timer = setInterval(() => this.pump(), 25);
  }

  async catalog(onProgress, referenceRequest, getProbeSignal) {
    // A large Internet request can spend its whole response budget on community servers.
    // A separate filtered request keeps the official hive visible while the rest arrives.
    const merged = new Map();
    const attempted = new Set();
    let reference = [];
    let probing;
    const report = rows => {
      for (const row of rows) mergeServer(merged, row);
      onProgress([...merged.values()]);
    };
    const probeMissing = () => {
      const signal = getProbeSignal();
      if (!signal || signal.aborted) return;
      if (probing || !reference.length || attempted.size >= 24) return;
      const targets = referenceTargets([...merged.values()], reference)
        .filter(row => !attempted.has(row.id)).slice(0, Math.min(4, 24 - attempted.size));
      if (!targets.length) return;
      for (const target of targets) attempted.add(target.id);
      probing = Promise.all(targets.map(target => this.ping(target, true, signal).catch(() => null))).then(rows => {
        report(rows.filter(Boolean));
      }).finally(() => {
        probing = null;
        probeMissing();
      });
    };
    const known = Promise.resolve(referenceRequest).then(rows => {
      reference = rows || [];
      probeMissing();
    });
    const progress = rows => {
      report(rows);
      probeMissing();
    };
    const results = await Promise.allSettled([
      this.servers(['gametagsnor', 'external,privHive'], 25_000, progress),
      this.servers(null, 120_000, progress),
    ]);
    if (results.every(result => result.status === 'rejected')) throw results[1].reason;
    await known;
    while (probing) await probing;
    const partial = results.some(result => result.status === 'rejected' || result.value.partial);
    return { rows: [...merged.values()], partial };
  }

  async servers(filter, timeout, onProgress) {
    const rows = new Map();
    const changed = new Map();
    const report = () => {
      if (!changed.size) return;
      onProgress([...changed.values()]);
      changed.clear();
    };
    let complete = null;
    let handle;
    let failure;
    let idleDeadline;
    const response = callbacks([
      [listEvent, (_self, request, index) => {
        try {
          const row = serverRow(this.serverDetail(this.matchmaking, request, index));
          if (!row) return;
          const previous = rows.get(row.id);
          mergeServer(rows, row);
          const current = rows.get(row.id);
          if (current !== previous) {
            changed.set(row.id, current);
            idleDeadline = Date.now() + 10_000;
          }
        } catch (error) {
          failure = error;
        }
      }],
      [listEvent, () => {}],
      [listEvent, (_self, _request, result) => { complete = result; }],
    ]);
    const pair = filter && koffi.alloc('uint8_t', 512);
    const filters = filter && koffi.alloc(PTR, 1);
    try {
      if (filter) {
        const bytes = Buffer.alloc(512);
        bytes.write(filter[0], 0, 255);
        bytes.write(filter[1], 256, 255);
        koffi.encode(pair, koffi.array('uint8_t', 512), bytes);
        koffi.encode(filters, PTR, pair);
      }
      idleDeadline = Date.now() + 12_000;
      handle = this.requestList(this.matchmaking, APP, filters || null, filter ? 1 : 0, response.object);
      if (!handle) throw new Error('Steam не принял запрос списка серверов.');
      const deadline = Date.now() + timeout;
      let reportAfter = 0;
      while (complete === null && !failure && Date.now() < Math.min(deadline, idleDeadline)) {
        await delay(100);
        if (changed.size && Date.now() >= reportAfter) {
          reportAfter = Date.now() + 1500;
          report();
        }
      }
      if (failure) throw failure;
      if (!rows.size && complete !== 2) throw new Error('Steam не вернул доступные серверы. Проверьте сеть и повторите запрос.');
      report();
      return { partial: complete !== 0 && complete !== 2 };
    } finally {
      if (handle) this.releaseList(this.matchmaking, handle);
      response.dispose();
      if (filters) koffi.free(filters);
      if (pair) koffi.free(pair);
    }
  }

  async ping(target, strictTitle = true, signal) {
    if (signal?.aborted || !Number.isInteger(target.queryPort) || target.queryPort < 1 || target.queryPort > 65535) return null;
    let complete = false;
    let row;
    let handle = -1;
    const response = callbacks([
      [pingEvent, (_self, details) => {
        try { row = serverRow(details); } catch {}
        complete = true;
      }],
      [ruleEnd, () => { complete = true; }],
    ]);
    try {
      handle = this.requestPing(this.matchmaking, toIp(target.ip), target.queryPort, response.object);
      if (handle === -1) return null;
      const deadline = Date.now() + 4500;
      while (!complete && !signal?.aborted && Date.now() < deadline) await delay(75);
      if (signal?.aborted) return null;
      return row?.id === target.id && (!strictTitle || titleKey(row) === titleKey(target)) ? row : null;
    } finally {
      if (!complete && handle !== -1) this.cancelRules(this.matchmaking, handle);
      response.dispose();
    }
  }

  async rules(server) {
    const strlen = koffi.load('ucrtbase.dll').func('size_t strlen(void *)');
    const chunks = new Map();
    let handle = -1;
    let complete = false;
    let failure;
    const response = callbacks([
      [ruleEvent, (_self, key, value) => {
        try {
          if (!key || !value || Number(strlen(key)) !== 2) return;
          const index = koffi.decode(key, 'uint16_t');
          const length = Number(strlen(value));
          if (length > 65_535 || chunks.size >= 256) throw new Error('Сервер прислал слишком большой список модов.');
          chunks.set(index, Buffer.from(koffi.decode(value, 'uint8_t', length)));
        } catch (error) {
          failure = error;
        }
      }],
      [ruleEnd, () => { failure = new Error('Сервер не ответил на запрос модов.'); }],
      [ruleEnd, () => { complete = true; }],
    ]);
    try {
      handle = this.requestRules(this.matchmaking, toIp(server.ip), server.queryPort, response.object);
      if (handle === -1) throw new Error('Steam не принял запрос модов.');
      const deadline = Date.now() + 10_000;
      while (!complete && !failure && Date.now() < deadline) await delay(75);
      if (failure) throw failure;
      if (!complete || !chunks.size) throw new Error('Не удалось прочитать список модов сервера.');
      const mods = decodeMods(chunks);
      if (server.modded && !mods.length) throw new Error('Сервер отмечен как модифицированный, но не прислал идентификаторы модов.');
      return mods;
    } finally {
      if (handle !== -1 && !complete) this.cancelRules(this.matchmaking, handle);
      response.dispose();
    }
  }

  modState(mod) {
    const id = BigInt(mod.id);
    const bits = this.state(this.workshop, id);
    const downloading = Boolean(bits & (16 | 32));
    const buffer = Buffer.alloc(32_768);
    const size = Buffer.alloc(8);
    const timestamp = Buffer.alloc(4);
    const success = !(bits & (8 | 16 | 32)) && Boolean(bits & 4) &&
      this.install(this.workshop, id, size, buffer, buffer.length, timestamp);
    const end = buffer.indexOf(0);
    const directory = success && end > 0 ? buffer.toString('utf8', 0, end) : '';
    return { id: mod.id, name: mod.name, directory, updating: downloading, wasInstalled: Boolean(bits & 4), needsUpdate: Boolean(bits & 8), subscribed: Boolean(bits & 1),
      bytes: Number(size.readBigUInt64LE()), updated: timestamp.readUInt32LE() * 1000 };
  }

  subscriptions() {
    const count = this.subscribedCount(this.workshop, true);
    if (!count || count > 100_000) return [];
    const ids = Buffer.alloc(count * 8);
    const copied = this.subscribedItems(this.workshop, ids, count, true);
    return Array.from({ length: Math.min(count, copied) }, (_, index) => String(ids.readBigUInt64LE(index * 8)));
  }

  modDownloadProgress(id) {
    const downloaded = Buffer.alloc(8);
    const total = Buffer.alloc(8);
    if (!this.downloadInfo(this.workshop, BigInt(id), downloaded, total)) return null;
    const bytesTotal = Number(total.readBigUInt64LE());
    return bytesTotal ? { downloaded: Math.min(bytesTotal, Number(downloaded.readBigUInt64LE())), total: bytesTotal } : null;
  }

  queue(mod) {
    const current = this.modState(mod);
    if (current.directory || current.updating) return;
    const id = BigInt(mod.id);
    const accepted = current.subscribed ? this.download(this.workshop, id, true) : this.subscribe(this.workshop, id);
    if (!accepted) throw new Error('Steam не принял запрос для мода ' + (mod.name || mod.id) + '.');
  }

  close() {
    clearInterval(this.timer);
    this.shutdown();
  }
}

module.exports = Steam;
