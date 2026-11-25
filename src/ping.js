const { createSocket } = require('node:dgram');
const { classify, formatVersion } = require('./domain');

const request = Buffer.concat([Buffer.from([255, 255, 255, 255, 0x54]), Buffer.from('Source Engine Query\0')]);

function decodeInfo(packet, target, ping) {
  if (packet.length < 6 || packet.readInt32LE() !== -1 || packet[4] !== 0x49) return null;
  let at = 6;
  function string() {
    const end = packet.indexOf(0, at);
    if (end < 0) throw new Error('Invalid server response');
    const value = packet.toString('utf8', at, end);
    at = end + 1;
    return value;
  }
  const name = string().trim();
  const map = string();
  const folder = string();
  string();
  if (folder.toLowerCase() !== 'dayz' || at + 9 >= packet.length) return null;
  at += 2;
  const players = packet[at++];
  const slots = packet[at++];
  const bots = packet[at++];
  at += 2;
  const password = Boolean(packet[at++]);
  at++;
  const version = formatVersion(string());
  const flags = packet[at++] || 0;
  if (flags & 0x80) {
    const reportedPort = packet.readUInt16LE(at);
    if (reportedPort && reportedPort !== target.port) return null;
    at += 2;
  }
  if (flags & 0x10) at += 8;
  if (flags & 0x40) {
    at += 2;
    string();
  }
  const tags = flags & 0x20 ? string() : '';
  const keys = tags.split(',');
  const minor = Number(version.split('.')[1]);
  return {
    id: target.id, ip: target.ip, port: target.port, queryPort: target.queryPort,
    name: name || target.name, map, players, slots, bots, password, version, ping,
    time: keys.find(key => /^\d{1,2}:\d{2}$/u.test(key)) || '',
    firstPerson: minor >= 30 ? !keys.includes('no3rd') : keys.includes('no3rd'),
    ...classify(tags),
  };
}

function pingServer(target) {
  if (!Number.isInteger(target.queryPort) || target.queryPort < 1 || target.queryPort > 65535) return Promise.resolve(null);
  return new Promise(resolve => {
    const socket = createSocket('udp4');
    let completed = false;
    let challenged = false;
    let sent;
    function finish(result) {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve(result);
    }
    function send(payload) {
      sent = performance.now();
      socket.send(payload, error => { if (error) finish(null); });
    }
    const timer = setTimeout(() => finish(null), 3000);
    socket.on('error', () => finish(null));
    socket.on('message', packet => {
      try {
        if (!challenged && packet.length === 9 && packet.readInt32LE() === -1 && packet[4] === 0x41) {
          challenged = true;
          send(Buffer.concat([request, packet.subarray(5)]));
          return;
        }
        const timing = Math.max(1, Math.round(performance.now() - sent));
        finish(decodeInfo(packet, target, timing));
      } catch { finish(null); }
    });
    socket.connect(target.queryPort, target.ip, () => { if (!completed) send(request); });
  });
}

module.exports = { pingServer, decodeInfo };
