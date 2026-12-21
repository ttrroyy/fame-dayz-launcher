const { isIPv4 } = require('node:net');
const { formatVersion } = require('./domain');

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
    // Keep the last good list: an empty one would mark its servers as offline.
    if (!response.ok) return saved ?? [];
    const { result } = await response.json();
    if (!Array.isArray(result)) return saved ?? [];
    saved = result.flatMap(row => {
      const ip = row?.endpoint?.ip;
      const port = row?.gamePort;
      const queryPort = row?.endpoint?.port;
      if (!publicIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535 ||
          typeof row.name !== 'string' || typeof row.map !== 'string') return [];
      const workshopMods = Array.isArray(row.mods) ? row.mods.slice(0, 255).flatMap(mod => {
        const id = String(mod?.steamWorkshopId ?? '');
        return /^[1-9]\d{0,19}$/u.test(id) && BigInt(id) <= 18446744073709551615n ?
          [{ id, name: typeof mod.name === 'string' ? mod.name.slice(0, 120) : '' }] : [];
      }) : undefined;
      const mods = Array.isArray(row.mods) ? {
        count: row.mods.length,
        names: row.mods.slice(0, 6).flatMap(mod => typeof mod?.name === 'string' ? [mod.name.slice(0, 100)] : []),
      } : null;
      const provisional = row.shard === 'private' && Number.isInteger(queryPort) && queryPort >= 1 && queryPort <= 65535 &&
        Number.isInteger(row.players) && Number.isInteger(row.maxPlayers);
      return [{
        id: ip + ':' + port, ip, port, queryPort, name: row.name, map: row.map, mods, workshopMods,
        provisional, official: row.shard === 'public', ping: null, players: row.players, slots: row.maxPlayers,
        password: row.password === true, firstPerson: row.firstPersonOnly === true, modded: Boolean(mods?.count),
        modNames: mods?.names, modCount: mods?.count,
        time: typeof row.time === 'string' ? row.time : '',
        version: formatVersion(row.version),
      }];
    });
    validUntil = Date.now() + 60_000;
    return saved;
  } catch {
    return saved ?? [];
  }
}

module.exports = { readReference };
