const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { writeDllCrosshair, removeDllCrosshair, moveReshadeDll, buildDllJson, writeDllJson, designToConfig } = require('../src/crosshair-dll');

const reshade = Buffer.from('MZ fixture ReShadeVersion\0original');
const hook = Buffer.from('MZ fixture FDZL hook');
const foreign = Buffer.from('MZ different DLL');
const design = { shape: 'cross', size: 4, opacity: 100 };

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'fdzl-dll-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const resources = path.join(directory, 'resources');
  await mkdir(path.join(resources, 'fix'), { recursive: true });
  await writeFile(path.join(resources, 'fix', 'fdzl_crosshair.dll'), hook);
  return {
    path: name => path.join(directory, name),
    put: (name, bytes) => writeFile(path.join(directory, name), bytes),
    get: name => readFile(path.join(directory, name)),
    install: fix => writeDllCrosshair(directory, design, resources, fix),
    restore: fix => removeDllCrosshair(directory, resources, fix),
  };
}

test('the fix moves the original without overwriting an occupied destination', async t => {
  const f = await setup(t);
  await f.put('dxgi.dll', reshade);
  await f.put('d3d11.dll', foreign);
  await assert.rejects(moveReshadeDll(f.path('dxgi.dll'), f.path('d3d11.dll'), reshade), { code: 'EEXIST' });
  assert.deepEqual(await f.get('dxgi.dll'), reshade);
  assert.deepEqual(await f.get('d3d11.dll'), foreign);
});

test('ordinary restore preserves ReShade and hooks restore the original to the current fix setting', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);

  await f.install(true);
  assert.deepEqual(await f.get('d3d11.dll'), hook);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);
  await f.restore(false);
  assert.deepEqual(await f.get('dxgi.dll'), reshade);
  await assert.rejects(f.get('d3d11.dll'), { code: 'ENOENT' });
  await assert.rejects(f.get('fdzl-reshade-backup.dll'), { code: 'ENOENT' });

  await f.install(false);
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await assert.rejects(f.get('dxgi.dll'), { code: 'ENOENT' });
});

test('startup recovery keeps the backup if the restoration path was replaced', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  await f.install(true);
  await f.put('d3d11.dll', foreign);
  await assert.rejects(f.restore(true), /уже занят/u);
  assert.deepEqual(await f.get('d3d11.dll'), foreign);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);
  await assert.rejects(f.install(true), /занят другой программой/u);
});

test('a failed D3D setup restores the parked ReShade bytes', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  await mkdir(f.path('fdzl_crosshair.json'));
  await assert.rejects(f.install(true));
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await assert.rejects(f.get('fdzl-reshade-backup.dll'), { code: 'ENOENT' });
});

test('recovery is repeatable after an interrupted copy', async t => {
  const f = await setup(t);
  await f.put('fdzl-reshade-backup.dll', reshade);
  await f.put('dxgi.dll', reshade);
  await f.restore(true);
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await assert.rejects(f.get('dxgi.dll'), { code: 'ENOENT' });
  await assert.rejects(f.get('fdzl-reshade-backup.dll'), { code: 'ENOENT' });
});

test('buildDllJson applies enabled flag from options', () => {
  const design = { shape: 'cross', size: 10, gap: 4, thickness: 2, stretch: 100,
    color: '#ff0000', opacity: 80, outline: true };
  const json = buildDllJson(design, { enabled: false });
  assert.equal(json.shape, 0);
  assert.equal(json.size, 10);
  assert.equal(json.enabled, false);
});

test('buildDllJson without options defaults to enabled', () => {
  const design = { shape: 'dot', size: 6, color: '#ffffff', opacity: 100, outline: false };
  const json = buildDllJson(design);
  assert.equal(json.shape, 1);
  assert.equal(json.enabled, true);
  assert.equal(json.outline, false);
});

test('writeDllJson writes fdzl_crosshair.json with enabled flag', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fdzl-json-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const design = { shape: 'cross', size: 8, gap: 3, thickness: 2, stretch: 120,
    color: '#aabbcc', opacity: 95, outline: true };
  await writeDllJson(dir, design, { enabled: false });
  const raw = await readFile(path.join(dir, 'fdzl_crosshair.json'), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.enabled, false);
  assert.equal(parsed.size, 8);
});

test('writeDllJson with no directory is a no-op', async () => {
  await writeDllJson(null, { shape: 'cross', size: 4, opacity: 100 });
});

test('the incompatible archive DLL cannot replace the game DLL', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  const resources = path.resolve(__dirname, '..');
  await assert.rejects(writeDllCrosshair(path.dirname(f.path('d3d11.dll')), {}, resources, true), /несовместима/u);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
});
