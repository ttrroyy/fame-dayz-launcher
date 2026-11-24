const { isIPv4 } = require('node:net');

const URL = 'https://dayzsalauncher.com/api/v1/launcher/servers/dayz';
let saved;
let validUntil = 0;

function publicIPv4(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168) &&
    !(a === 198 && (b === 18 || b === 19));
}

async function readReference() {
  if (saved && Date.now() < validUntil) return saved;
  try {
    const response = await fetch(URL, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return [];
    const { result } = await response.json();
    if (!Array.isArray(result)) return [];
    saved = result.flatMap(row => {
      const ip = row?.endpoint?.ip;
      const port = row?.gamePort;
      const queryPort = row?.endpoint?.port;
      if (!publicIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535 ||
          typeof row.name !== 'string' || typeof row.map !== 'string') return [];
      return [{ id: ip + ':' + port, ip, queryPort, name: row.name, map: row.map }];
    });
    validUntil = Date.now() + 60_000;
    return saved;
  } catch {
    return [];
  }
}

module.exports = { readReference };
