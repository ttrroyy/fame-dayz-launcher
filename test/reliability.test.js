const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { keepSaved, stampSeen } = require('../src/domain');
const { saveProfileControls } = require('../src/dayz-profile');

test('servers offline for days leave the saved catalog unless the user needs them', () => {
  const day = 24 * 60 * 60_000;
  const now = 100 * day;
  const online = stampSeen({ id: 'a', lastSeen: 1 }, now);
  assert.equal(online.lastSeen, now);
  const gone = stampSeen({ ...online, offline: true }, now + 5 * day);
  assert.equal(gone.lastSeen, now);
  assert.equal(keepSaved(gone, new Set(), now + day), true);
  assert.equal(keepSaved(gone, new Set(), now + 5 * day), false);
  assert.equal(keepSaved(gone, new Set(['a']), now + 5 * day), true);
  assert.equal(keepSaved({ id: 'old', offline: true }, new Set(), now), true); // saved before 0.1.3
  assert.equal(keepSaved({ ...gone, offline: false }, new Set(), now + 5 * day), true);
});

test('an unavailable server index keeps the last good list', async t => {
  const row = { endpoint: { ip: '8.8.8.8', port: 27016 }, gamePort: 2302, name: 'A', map: 'enoch',
    shard: 'private', players: 1, maxPlayers: 10, version: '1.28.1' };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ result: [row] }) }));
  const { readReference } = require('../src/reference');
  assert.equal((await readReference()).length, 1);
  now += 120_000;
  fetchMock.mock.mockImplementation(async () => ({ ok: false }));
  assert.equal((await readReference()).length, 1);
  fetchMock.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal((await readReference()).length, 1);
});

test('a damaged DayZ profile backup does not block the settings', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fdzl-profile-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const profile = path.join(folder, 'me_settings.DayZProfile');
  const backup = path.join(folder, 'backup.json');
  await writeFile(profile, 'mouseSmoothing=1;\r\n');
  await writeFile(backup, '{"broken');
  assert.equal(await saveProfileControls(folder, 'me', backup, { mouse: true }, async () => 'saved'), 'saved');
  assert.equal(await readFile(profile, 'utf8'), 'mouseSmoothing=0;\r\n');
  assert.equal(JSON.parse(await readFile(backup, 'utf8'))['me_settings.DayZProfile'], '1');
});
