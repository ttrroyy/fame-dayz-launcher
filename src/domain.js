const { isIPv4 } = require('node:net');

function endpoint(ip, port) {
  if (!isIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Некорректный IPv4-адрес или порт.');
  }
  return ip + ':' + port;
}

function classify(tags) {
  const parts = tags.toLowerCase().split(',').map(tag => tag.trim());
  return {
    official: parts.some(tag => tag.startsWith('shard')) &&
      !parts.includes('privhive') && !parts.includes('external'),
    modded: parts.includes('mod'),
  };
}

function mergeServer(servers, server) {
  const id = endpoint(server.ip, server.port);
  const previous = servers.get(id);
  if (!previous || server.ping < previous.ping) servers.set(id, { ...server, id });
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

function launchArguments(server, modPaths, password) {
  endpoint(server.ip, server.port);
  if (modPaths.some(path => /[;"]/u.test(path))) {
    throw new Error('В пути к моду обнаружен недопустимый символ.');
  }
  if (/["\r\n\0]/u.test(password)) throw new Error('Пароль содержит недопустимый символ.');
  const args = ['0', '1', '0', '-exe', 'DayZ_x64.exe', '-connect=' + server.ip, '-port=' + server.port, '-nosplash'];
  if (password) args.push('-password=' + password);
  if (modPaths.length) args.push('-mod=' + modPaths.join(';'));
  return args;
}

module.exports = { endpoint, classify, mergeServer, decodeMods, launchArguments };
