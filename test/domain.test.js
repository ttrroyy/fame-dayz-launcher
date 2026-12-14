const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify, mergeServer, filterCatalog, catalogWithReference, referenceTargets, decodeMods, launchArguments, launchParameters, formatVersion, queueSize } = require('../src/domain');
const { normalizeInstallPath } = require('../src/install');
const { newerThan, releaseUpdate } = require('../src/updates');
const { decodeInfo } = require('../src/ping');
const country = require('../src/country');

test('catalog deduplicates by game port and preserves the better ping', () => {
  const catalog = new Map();
  const server = { ip: '192.0.2.1', port: 2302, queryPort: 27016, ping: 40, name: 'Same name' };
  mergeServer(catalog, server);
  mergeServer(catalog, { ...server, queryPort: 27018, ping: 25 });
  mergeServer(catalog, { ...server, port: 2402 });
  assert.equal(catalog.size, 2);
  assert.equal(catalog.get('192.0.2.1:2302').queryPort, 27018);
  assert.equal(catalog.get('192.0.2.1:2402').name, 'Same name');
});

test('community tags take precedence over the claimed shard', () => {
  assert.deepEqual(classify('battleye,shard123,lqs0'), { official: true, modded: false });
  assert.deepEqual(classify('external,privHive,shard123,mod'), { official: false, modded: true });
  assert.equal(classify('').official, false);
});

test('clone filtering keeps the matching address and distinct community instances', () => {
  const base = { name: 'MIDNIGHT PLUS 3PP | Chernarus', map: 'chernarusplus', players: 127, slots: 127, bots: 0 };
  const original = { ...base, id: '192.0.2.1:2302' };
  const clone = { ...base, id: '192.0.2.2:2302', name: 'midnight plus 3pp| Chernarus' };
  const otherInstance = { ...base, id: '192.0.2.3:2302', name: 'MIDNIGHT PLUS 3PP | n2 | Chernarus', players: 110, slots: 110 };
  const almostFullClone = { ...clone, id: '192.0.2.4:2302', players: 114 };
  assert.deepEqual(filterCatalog([original, clone, almostFullClone, otherInstance], [original]), [original, otherInstance]);
  assert.deepEqual(filterCatalog([original, clone, otherInstance]), [otherInstance]);
  assert.deepEqual(referenceTargets([clone, almostFullClone], [original, otherInstance]), [original]);
  assert.deepEqual(referenceTargets([original, clone], [original]), []);
  assert.deepEqual(filterCatalog([clone], [original]), []);
  assert.deepEqual(filterCatalog([clone], [], true), []);
  assert.deepEqual(filterCatalog([otherInstance]), [otherInstance]);
  assert.deepEqual(filterCatalog([{ ...otherInstance, bots: 110 }, { ...base, players: 128 }]), []);
});

test('catalog supplements missing community addresses without reviving a rejected live row', () => {
  const seed = { id: '192.0.2.1:2302', name: 'Community', map: 'enoch', players: 40, slots: 60, provisional: true };
  const clone = { id: '192.0.2.2:2302', name: seed.name, map: seed.map, players: 127, slots: 127, bots: 127 };
  assert.deepEqual(catalogWithReference([clone], [seed, seed], new Map(), false), [seed]);
  assert.deepEqual(catalogWithReference([{ ...seed, bots: 40 }], [seed], new Map(), false), []);
  const live = { ...seed, provisional: false, ping: 22, modded: false };
  const result = catalogWithReference([], [seed], new Map([[seed.id, live]]), false);
  assert.deepEqual(result, [{ ...live, modCount: 0 }]);
});

test('Workshop rules preserve load order and 64-bit IDs across packet chunks', () => {
  const workshopId = Buffer.alloc(8);
  workshopId.writeBigUInt64LE(9007199254740995n);
  const packed = Buffer.concat([
    Buffer.from([2, 0, 6, 0, 255, 0, 1, 0, 0, 0, 0, 0, 2]),
    Buffer.from([0, 0, 0, 0, 0x18]), workshopId, Buffer.from([2]), Buffer.from('CF'),
    Buffer.from([0, 0, 0, 0, 2, 42, 1, 4]), Buffer.from('Dabs'),
    Buffer.from([1, 3]), Buffer.from('bik'),
  ]);
  const escapes = { 0: [1, 2], 1: [1, 1], 255: [1, 3] };
  const encoded = Buffer.from([...packed].flatMap(byte => escapes[byte] || [byte]));
  assert.deepEqual(decodeMods(new Map([[2, encoded.subarray(9)], [1, encoded.subarray(0, 9)]])), [
    { id: '9007199254740995', name: 'CF' }, { id: '298', name: 'Dabs' },
  ]);
  assert.throws(() => decodeMods(new Map([[1, encoded.subarray(0, -1)]])), /не полностью/u);
});

test('BattlEye arguments use the game port and preserve Workshop order', () => {
  const server = { ip: '192.0.2.1', port: 2302, queryPort: 27016 };
  assert.deepEqual(launchArguments(server, ['D:\\Steam Library\\1', 'D:\\Steam Library\\2'], 'server pass'), [
    '0', '1', '0', '-exe', 'DayZ_x64.exe', '-connect=192.0.2.1', '-port=2302', '-nosplash',
    '-password=server pass', '-mod=D:\\Steam Library\\1;D:\\Steam Library\\2',
  ]);
  assert.throws(() => launchArguments({ ...server, port: 0 }, [], ''), /IPv4/u);
  assert.throws(() => launchArguments(server, ['D:\\invalid;name'], ''), /недопустимый/u);
});

test('Discord shortcodes remain literal in DayZ arguments', () => {
  const name = ':crossed_swords: Survivor';
  assert.equal(launchArguments(null, [], '', { profile: name }).at(-1), '-name=' + name);
});

test('standalone launch can use picked mods and safely tokenized parameters', () => {
  assert.deepEqual(launchArguments(null, ['D:\\Steam Library\\1'], '', {
    profile: '⚔️ Player', parameters: '-world=empty -profiles="D:\\My Profile"',
  }), ['0', '1', '0', '-exe', 'DayZ_x64.exe', '-name=:crossed_swords: Player',
    '-world=empty', '-profiles=D:\\My Profile', '-mod=D:\\Steam Library\\1']);
  assert.throws(() => launchParameters('-world="empty'), /кавычки/u);
  assert.throws(() => launchParameters('-exe=Other.exe'), /задаёт FDZL/u);
});

test('versions and IP country lookups use stable display values', () => {
  assert.equal(formatVersion(130164289), '1.30.164289');
  assert.equal(formatVersion('1.18.155458'), '1.18.155458');
  assert.equal(country('195.18.27.183'), 'RU');
  assert.equal(country('8.8.8.8'), 'US');
  assert.equal(newerThan('v0.10.0', '0.9.9'), true);
  assert.equal(newerThan('v0.3.0', '0.3.0'), false);
});

test('direct ping decodes a DayZ reply separately from its query port', () => {
  const port = Buffer.alloc(2);
  port.writeUInt16LE(2302);
  const payload = Buffer.concat([
    Buffer.from([255, 255, 255, 255, 0x49, 17]),
    Buffer.from('DayZ server\0chernarusplus\0dayz\0DayZ\0'),
    Buffer.from([0, 0, 21, 60, 0, 100, 119, 1, 1]),
    Buffer.from('1.30.164289\0'),
    Buffer.from([0xa0]), port,
    Buffer.from('battleye,external,mod,13:15,lqs12\0'),
  ]);
  const server = { id: '192.0.2.1:2302', ip: '192.0.2.1', port: 2302, queryPort: 2305 };
  const outcome = decodeInfo(payload, server, 27);
  assert.equal(outcome.queryPort, 2305);
  assert.equal(outcome.ping, 27);
  assert.equal(outcome.players, 21);
  assert.equal(outcome.queue, 12);
  assert.equal(outcome.reportedGamePort, true);
  assert.equal(outcome.password, true);
  assert.equal(outcome.modded, true);
  assert.equal(decodeInfo(payload, { ...server, port: 2303 }, 27), null);
});

test('updates match the distribution and accept both 0.1 and 0.1.0 release tags', () => {
  const release = {
    tag_name: 'v0.1.1',
    body: '  Notes from GitHub\n\n- New feature\n',
    assets: [
      { name: 'FDZL-0.1.1-setup-x64.exe', browser_download_url: 'https://example.org/wrong.exe' },
      { name: 'FDZL-0.1.1-portable-win-x64.zip' },
    ],
  };
  const portable = releaseUpdate(release, '0.1.0', 'portable');
  const setup = releaseUpdate(release, '0.1', 'setup');
  assert.equal(portable.current, '0.1');
  assert.equal(portable.available, true);
  assert.equal(portable.downloadUrl, 'https://github.com/ttrroyy/fame-dayz-launcher/releases/download/v0.1.1/FDZL-0.1.1-portable-win-x64.zip');
  assert.equal(setup.downloadUrl, 'https://github.com/ttrroyy/fame-dayz-launcher/releases/download/v0.1.1/FDZL-0.1.1-setup-x64.exe');
  assert.equal(setup.notes, 'Notes from GitHub\n\n- New feature');
  assert.equal(releaseUpdate({ ...release, tag_name: 'v0.1' }, '0.1.0', 'portable').notes, setup.notes);
  assert.equal(releaseUpdate({ ...release, draft: true }, '0.1', 'setup').notes, '');
  assert.equal(releaseUpdate({ ...release, prerelease: true }, '0.1', 'setup').notes, '');
  assert.equal(releaseUpdate(null, '0.1', 'portable').notes, '');
  assert.equal(releaseUpdate({ ...release, assets: release.assets.slice(0, 1) }, '0.1', 'portable').downloadUrl, null);
  assert.equal(releaseUpdate({ ...release, tag_name: 'v0.1' }, '0.1.0', 'portable').available, false);
  assert.equal(releaseUpdate({ ...release, prerelease: true }, '0.1', 'setup').latest, null);
  assert.equal(releaseUpdate(null, '0.1', 'setup').available, false);
});

test('server queue is optional and drive letters keep standard Windows casing', () => {
  assert.equal(queueSize('battleye,lqs0'), 0);
  assert.equal(queueSize('battleye,lqs12extra'), 0);
  assert.equal(queueSize('battleye'), 0);
  assert.equal(normalizeInstallPath('c:\\Programs\\Steam\\DayZ'), 'C:\\Programs\\Steam\\DayZ');
});
