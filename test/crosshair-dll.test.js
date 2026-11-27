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

test('buildDllJson merges design with hotkeys and presets', () => {
  const design = { shape: 'cross', size: 10, gap: 4, thickness: 2, stretch: 100,
    color: '#ff0000', opacity: 80, outline: true };
  const extras = { hotkey: 120, cycleHotkey: 121,
    presets: [{ shape: 'dot', size: 6, color: '#00ff00', opacity: 100, outline: false },
              { shape: 'circle', size: 16, color: '#0000ff', opacity: 90, outline: true }] };
  const json = buildDllJson(design, extras);
  assert.equal(json.shape, 0);
  assert.equal(json.size, 10);
  assert.equal(json.hotkey, 120);
  assert.equal(json.cycleHotkey, 121);
  assert.equal(json.presets.length, 2);
  assert.equal(json.presets[0].shape, 1);
  assert.equal(json.presets[1].shape, 2);
  assert.equal(json.presetIndex, 0);
});

test('buildDllJson without extras produces plain config', () => {
  const design = { shape: 'dot', size: 6, color: '#ffffff', opacity: 100, outline: false };
  const json = buildDllJson(design);
  assert.equal(json.shape, 1);
  assert.equal(json.enabled, true);
  assert.equal(json.outline, false);
  assert.equal(json.hotkey, undefined);
  assert.equal(json.presets, undefined);
});

test('writeDllJson writes fdzl_crosshair.json with presets', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fdzl-json-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const design = { shape: 'cross', size: 8, gap: 3, thickness: 2, stretch: 120,
    color: '#aabbcc', opacity: 95, outline: true };
  const extras = { hotkey: 113, cycleHotkey: 114,
    presets: [{ shape: 'circle', size: 12, color: '#00ff00', opacity: 100, outline: false }] };
  await writeDllJson(dir, design, extras);
  const raw = await readFile(path.join(dir, 'fdzl_crosshair.json'), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.hotkey, 113);
  assert.equal(parsed.cycleHotkey, 114);
  assert.equal(parsed.presets.length, 1);
  assert.equal(parsed.presets[0].shape, 2);
  assert.equal(parsed.size, 8);
});

test('writeDllJson with no directory is a no-op', async () => {
  await writeDllJson(null, { shape: 'cross', size: 4, opacity: 100 });
});
