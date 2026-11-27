const { createSocket } = require('node:dgram');
const { classify, formatVersion, queueSize } = require('./domain');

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
  let reportedGamePort = false;
  if (flags & 0x80) {
    const reportedPort = packet.readUInt16LE(at);
    if (reportedPort && reportedPort !== target.port) return null;
    reportedGamePort = reportedPort === target.port;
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
    reportedGamePort,
    name: name || target.name, map, players, slots, bots, password, version, ping, queue: queueSize(tags),
    time: keys.find(key => /^\d{1,2}:\d{2}$/u.test(key)) || '',
    firstPerson: minor >= 30 ? !keys.includes('no3rd') : keys.includes('no3rd'),
    ...classify(tags),
  };
}

function pingServer(target, sampleCount = 3, signal) {
  if (signal?.aborted || !Number.isInteger(target.queryPort) || target.queryPort < 1 || target.queryPort > 65535) return Promise.resolve(null);
  return new Promise(resolve => {
    const socket = createSocket('udp4');
    let completed = false;
    let challenge;
    let challenges = 0;
    let sent;
    let nextSample;
    const samples = [];
    function finish(result) {
      if (completed) return;
      completed = true;
      signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      clearTimeout(nextSample);
      try { socket.close(); } catch {}
      resolve(result);
    }
    function send(payload) {
      sent = performance.now();
      socket.send(payload, error => { if (error) finish(null); });
    }
    const result = () => {
      if (!samples.length) return null;
      const timings = samples.map(row => row.ping).sort((a, b) => a - b);
      const middle = Math.floor(timings.length / 2);
      return { ...samples.at(-1), ping: timings.length === 2 ? Math.round((timings[0] + timings[1]) / 2) : timings[middle], pingSource: 'udp' };
    };
    const timer = setTimeout(() => finish(result()), 2000);
    const abort = () => finish(null);
    signal?.addEventListener('abort', abort, { once: true });
    socket.on('error', () => finish(null));
    socket.on('message', packet => {
      if (sent === undefined) return;
      try {
        if (packet.length === 9 && packet.readInt32LE() === -1 && packet[4] === 0x41) {
          const token = packet.subarray(5);
          if (++challenges > 4 || challenge?.equals(token)) return;
          challenge = token;
          send(Buffer.concat([request, challenge]));
          return;
        }
        const timing = Math.max(1, Math.round(performance.now() - sent));
        const row = decodeInfo(packet, target, timing);
        if (!row) return;
        sent = undefined;
        samples.push(row);
        if (samples.length === sampleCount) finish(result());
        else nextSample = setTimeout(() => send(challenge ? Buffer.concat([request, challenge]) : request), 80);
      } catch { finish(result()); }
    });
    socket.connect(target.queryPort, target.ip, () => { if (!completed) send(request); });
  });
}

module.exports = { pingServer, decodeInfo };
