const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { availableDesign, normalize } = require('../src/crosshair');
const { moveReshadeDll, removeLegacyCrosshair } = require('../src/reshade-dll');

const reshade = Buffer.from('MZ fixture ReShadeVersion\0original');
const foreign = Buffer.from('MZ fixture unrelated DLL');
const backup = 'fdzl-reshade-backup.dll';

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'fdzl-dll-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    file: name => path.join(directory, name),
    put: (name, bytes) => writeFile(path.join(directory, name), bytes),
    get: name => readFile(path.join(directory, name)),
    cleanup: () => removeLegacyCrosshair(directory),
  };
}

test('a saved D3D design migrates to the external overlay without changing its appearance', () => {
  const legacy = normalize({ mode: 'dll', shape: 'dot', size: 12, color: '#ff0000' });
  assert.deepEqual(availableDesign(legacy, true), { ...legacy, mode: 'overlay' });
});

test('cleanup restores the parked DLL without removing unrelated files', async t => {
  const f = await setup(t);
  await mkdir(f.file('fdzl'));
  await f.put('dxgi.dll', foreign);
  await f.put(backup, reshade);
  await f.put('fdzl/keep.txt', 'user file');

  await f.cleanup();
  await f.cleanup();
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  assert.deepEqual(await f.get('dxgi.dll'), foreign);
  assert.equal((await f.get('fdzl/keep.txt')).toString(), 'user file');
  await assert.rejects(f.get(backup), { code: 'ENOENT' });
});

test('recovery and ReShade rename preserve foreign destinations', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', foreign);
  await f.put('dxgi.dll', reshade);
  await f.put(backup, reshade);
  await assert.rejects(f.cleanup(), /уже занят/u);
  await assert.rejects(moveReshadeDll(f.file('dxgi.dll'), f.file('d3d11.dll'), reshade), { code: 'EEXIST' });
  assert.deepEqual(await f.get('d3d11.dll'), foreign);
  assert.deepEqual(await f.get('dxgi.dll'), reshade);
  assert.deepEqual(await f.get(backup), reshade);
});

test('ReShade fix renames dxgi.dll to d3d11.dll every time and reports when it is already done', async t => {
  const { renameReshadeToD3d11 } = require('../src/reshade-dll');
  const f = await setup(t);
  await f.put('dxgi.dll', reshade);
  assert.equal(await renameReshadeToD3d11(f.directory), 'renamed');
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await assert.rejects(f.get('dxgi.dll'), { code: 'ENOENT' });
  assert.equal(await renameReshadeToD3d11(f.directory), 'already');
  assert.deepEqual(await f.get('d3d11.dll'), reshade);

  const newer = Buffer.from('MZ fixture ReShadeVersion\0newer');
  await f.put('dxgi.dll', newer);
  assert.equal(await renameReshadeToD3d11(f.directory), 'renamed');
  assert.deepEqual(await f.get('d3d11.dll'), newer);
  await assert.rejects(f.get('dxgi.dll'), { code: 'ENOENT' });
});

test('ReShade fix parks a foreign d3d11.dll instead of deleting it and ignores a foreign dxgi.dll', async t => {
  const { renameReshadeToD3d11 } = require('../src/reshade-dll');
  const { readdir } = require('node:fs/promises');
  const f = await setup(t);
  await f.put('d3d11.dll', foreign);
  await f.put('dxgi.dll', reshade);
  assert.equal(await renameReshadeToD3d11(f.directory), 'renamed');
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  const parked = (await readdir(f.directory)).filter(name => /^d3d11\.dll\.fdzl-\d+\.bak$/u.test(name));
  assert.equal(parked.length, 1);
  assert.deepEqual(await f.get(parked[0]), foreign);

  const g = await setup(t);
  await g.put('dxgi.dll', foreign);
  assert.equal(await renameReshadeToD3d11(g.directory), 'none');
  assert.deepEqual(await g.get('dxgi.dll'), foreign);
});

test('folder comparison accepts only an exact copy plus allowed extras', async t => {
  const sameTree = require('../src/same-tree');
  const f = await setup(t);
  for (const root of ['a', 'b']) {
    await mkdir(f.file(root + '/sub'), { recursive: true });
    await f.put(root + '/x.fx', 'one');
    await f.put(root + '/sub/y.fx', 'two');
  }
  assert.equal(await sameTree(f.file('a'), f.file('b')), true);
  await f.put('b/fdzl_xhair.fx', 'crosshair');
  assert.equal(await sameTree(f.file('a'), f.file('b')), false);
  assert.equal(await sameTree(f.file('a'), f.file('b'), ['fdzl_xhair.fx']), true);
  await f.put('b/sub/y.fx', 'TWO');
  assert.equal(await sameTree(f.file('a'), f.file('b'), ['fdzl_xhair.fx']), false);
  await f.put('b/sub/y.fx', 'two');
  await f.put('a/sub/z.fx', 'new');
  assert.equal(await sameTree(f.file('a'), f.file('b'), ['fdzl_xhair.fx']), false);
});

test('BattlEye and shader repair skip an identical install and replace a changed one', async t => {
  const restoreBattleye = require('../src/battleye-repair');
  const restoreShaders = require('../src/shaders-repair');
  const f = await setup(t);
  const root = path.join(__dirname, '..', 'fix');
  const signal = new AbortController().signal;
  assert.equal(await restoreBattleye(f.directory, path.join(root, 'BattlEye.zip'), signal, async () => {}), true);
  assert.equal(await restoreBattleye(f.directory, path.join(root, 'BattlEye.zip'), signal, async () => {}), false);
  await f.put('BattlEye/BELauncher.ini', 'changed');
  assert.equal(await restoreBattleye(f.directory, path.join(root, 'BattlEye.zip'), signal, async () => {}), true);
  assert.notEqual((await f.get('BattlEye/BELauncher.ini')).toString(), 'changed');

  assert.equal(await restoreShaders(f.directory, path.join(root, 'Shaders.zip'), signal), true);
  await f.put('reshade-shaders/Shaders/fdzl_xhair.fx', 'crosshair');
  assert.equal(await restoreShaders(f.directory, path.join(root, 'Shaders.zip'), signal), false);
  const { readdir } = require('node:fs/promises');
  assert.deepEqual((await readdir(f.directory)).filter(name => name.startsWith('.fdzl-')), []);
});
