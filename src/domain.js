const { isIPv4 } = require('node:net');

function endpoint(ip, port) {
  if (!isIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Некорректный IPv4-адрес или порт.');
  }
  return ip + ':' + port;
}

function formatVersion(version) {
  const value = String(version || '').trim();
  const parts = /^(\d)(\d{2})(\d{5,7})$/u.exec(value);
  return parts ? [parts[1], Number(parts[2]), parts[3]].join('.') : value;
}

function launchParameters(value) {
  if (/[\r\n\0]/u.test(value) || (value.match(/"/gu) || []).length % 2) {
    throw new Error('Проверьте кавычки в дополнительных параметрах.');
  }
  const args = (value.match(/(?:[^"\s]+|"[^"]*")+/gu) || []).map(token => token.replaceAll('"', ''));
  if (args.some(arg => !/^-[a-z][a-z0-9]*(?:=.*)?$/iu.test(arg) ||
      /^-(?:exe|connect|port|password|mod|servermod|name|bepath|battleye|skipbattleye|nobattleye|nobe)(?:=|$)/iu.test(arg))) {
    throw new Error('Дополнительные параметры должны быть в формате -параметр или -параметр=значение. Параметры подключения и BattlEye задаёт FDZL.');
  }
  return args;
}

function classify(tags) {
  const parts = tags.toLowerCase().split(',').map(tag => tag.trim());
  return {
    official: parts.some(tag => tag.startsWith('shard')) &&
      !parts.includes('privhive') && !parts.includes('external'),
    modded: parts.includes('mod'),
  };
}

function queueSize(tags) {
  return Number(tags.match(/(?:^|,)\s*lqs(\d{1,6})(?=\s*(?:,|$))/iu)?.[1] || 0);
}

// Offline servers stay in the saved catalog for a few days, then only if the user needs them.
const offlineKeepMs = 3 * 24 * 60 * 60_000;
function stampSeen(row, now = Date.now()) {
  return { ...row, lastSeen: row.offline ? row.lastSeen ?? now : now };
}
function keepSaved(row, wanted, now = Date.now()) {
  return !row.offline || wanted.has(row.id) || !(now - row.lastSeen > offlineKeepMs);
}

function mergeServer(servers, server) {
  const id = endpoint(server.ip, server.port);
  const previous = servers.get(id);
  if (!previous || server.ping < previous.ping) servers.set(id, { ...server, id });
}

function titleKey(server) {
  const name = server.name.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ').replace(/\s*\|\s*/gu, '|').trim();
  return name + '\0' + server.map.trim().toLowerCase();
}

const copySignal = row => !row.official && (row.bots || row.slots === 127 && row.players === row.slots);

function referenceTargets(servers, reference) {
  const inCatalog = new Set(servers.map(row => row.id));
  const titles = new Set(servers.filter(copySignal).map(titleKey));
  return reference.filter(row => !inCatalog.has(row.id) && titles.has(titleKey(row)));
}

function filterCatalog(servers, reference = [], collecting = false) {
  const byTitle = new Map();
  for (const row of reference) {
    const key = titleKey(row);
    if (!byTitle.has(key)) byTitle.set(key, new Set());
    byTitle.get(key).add(row.id);
  }

  const plausible = servers.filter(row =>
    !row.bots && row.players >= 0 && row.slots > 0 && row.slots <= 127 && row.players <= row.slots);
  const copiedTitles = new Set(servers.filter(copySignal).map(titleKey));
  const fullGroups = new Map();
  const candidates = plausible.map(row => {
    const key = titleKey(row);
    const full = !row.official && row.players === row.slots;
    const group = key + '\0' + row.slots;
    if (full) fullGroups.set(group, (fullGroups.get(group) || 0) + 1);
    return { row, full, group, corroborated: byTitle.get(key), copied: copiedTitles.has(key) };
  });

  return candidates.filter(({ row, full, group, corroborated, copied }) => {
    if (row.official || corroborated?.has(row.id)) return true;
    if (copied && corroborated?.size) return false;
    if (!full) return true;
    if (fullGroups.get(group) > 1) return false;
    return row.slots !== 127 || (!collecting && !corroborated?.size);
  }).map(({ row }) => row);
}

function catalogWithReference(live, reference, verified, collecting) {
  const evidence = new Map(live.map(row => [row.id, row]));
  for (const [id, row] of verified) evidence.set(id, row);
  const seen = new Map(reference.map(row => [row.id, row]));
  const cleaned = filterCatalog([...evidence.values()], reference, collecting).map(row => {
    if (!row.modded) return { ...row, modCount: 0 };
    const match = seen.get(row.id);
    return match?.mods && titleKey(match) === titleKey(row) ?
      { ...row, modCount: match.mods.count, modNames: match.mods.names } : row;
  });

  // The broad Steam list can be saturated by bot listings. These addresses
  // fill its coverage gaps while their live ping is still unknown.
  const indexed = filterCatalog([...seen.values()].filter(row => row.provisional && !evidence.has(row.id)), [], collecting);
  for (const row of indexed) cleaned.push(row);
  return cleaned;
}

function decodeMods(chunks) {
  const encoded = Buffer.concat([...chunks].sort(([a], [b]) => a - b).map(([, bytes]) => bytes));
  const data = [];
  for (let i = 0; i < encoded.length; i++) {
    const byte = encoded[i];
    if (byte !== 1) data.push(byte);
    else {
      const escape = encoded[++i];
      if (escape !== 1 && escape !== 2 && escape !== 3) throw new Error('Неверные данные модов.');
      data.push(escape === 1 ? 1 : escape === 2 ? 0 : 255);
    }
  }

  const bytes = Buffer.from(data);
  let offset = 0;
  function take(size) {
    if (offset + size > bytes.length) throw new Error('Список модов получен не полностью.');
    const value = bytes.subarray(offset, offset + size);
    offset += size;
    return value;
  }

  if (take(1)[0] !== 2) throw new Error('Неизвестный формат списка модов DayZ.');
  take(1);
  let dlcs = take(2).readUInt16LE();
  while (dlcs) {
    take(4);
    dlcs &= dlcs - 1;
  }

  const count = take(1)[0];
  const mods = new Map();
  for (let i = 0; i < count; i++) {
    take(4);
    const length = take(1)[0] & 15;
    if (length > 8) throw new Error('Неизвестный формат идентификатора Workshop.');
    const idBytes = take(length);
    let id = 0n;
    for (let j = idBytes.length - 1; j >= 0; j--) id = (id << 8n) | BigInt(idBytes[j]);
    const name = take(take(1)[0]).toString('utf8');
    if (id === 0n) throw new Error('Сервер требует мод без идентификатора Steam Workshop: ' + name);
    if (!mods.has(String(id))) mods.set(String(id), { id: String(id), name });
  }
  const signatures = take(1)[0];
  for (let i = 0; i < signatures; i++) take(take(1)[0]);
  return [...mods.values()];
}

// Older profiles contain the display glyphs instead of the original Discord codes.
const profileCodes = new Map();
for (const [code, glyph] of Object.entries(require('./data/emoji-shortcodes'))) {
  const key = glyph.replaceAll('\ufe0f', '');
  if (!profileCodes.has(key)) profileCodes.set(key, ':' + code + ':');
}
function gameNickname(name) {
  return Array.from(new Intl.Segmenter().segment(name), ({ segment }) =>
    profileCodes.get(segment.replaceAll('\ufe0f', '')) ?? segment).join('');
}

function launchArguments(server, modPaths, password, options = { splash: true }) {
  if (server) endpoint(server.ip, server.port);
  if (modPaths.some(path => /[;"]/u.test(path))) {
    throw new Error('В пути к моду обнаружен недопустимый символ.');
  }
  if (/["\r\n\0]/u.test(password)) throw new Error('Пароль содержит недопустимый символ.');
  const args = ['0', '1', '0', '-exe', 'DayZ_x64.exe'];
  if (server) args.push('-connect=' + server.ip, '-port=' + server.port);
  if (options.splash) args.push('-nosplash');
  if (options.pause) args.push('-nopause');
  if (!options.video?.enabled && options.windowed) args.push('-window');
  if (options.noBenchmark) args.push('-nobenchmark');
  if (options.scriptDebug) args.push('-scriptDebug=true');
  if (options.profile && !/["\r\n\0]/u.test(options.profile)) args.push('-name=' + gameNickname(options.profile));
  if (password) args.push('-password=' + password);
  if (options.parameters) {
    const extra = launchParameters(options.parameters);
    args.push(...(options.video?.enabled ? extra.filter(arg => !/^-(?:window|fullscreen|x|y)(?:=|$)/iu.test(arg)) : extra));
  }
  if (modPaths.length) args.push('-mod=' + modPaths.join(';'));
  return args;
}

module.exports = {
  endpoint, stampSeen, keepSaved, formatVersion, classify, queueSize, mergeServer, titleKey, referenceTargets, filterCatalog, catalogWithReference, decodeMods, launchArguments, launchParameters,
};
