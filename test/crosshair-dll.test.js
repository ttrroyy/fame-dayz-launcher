const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { writeDllCrosshair, removeDllCrosshair, moveReshadeDll, buildDllJson, writeDllJson,
  designToConfig, incompatibleHooks } = require('../src/crosshair-dll');
const { availableDesign, legacyGeometry, normalize, presets, rasterSize, rasterSpans } = require('../src/crosshair');

const reshade = Buffer.from('MZ fixture ReShadeVersion\0original');
const hook = Buffer.from('MZ fixture FDZL hook');
const injector = Buffer.from('MZ fixture FDZL injector');
const design = { shape: 'cross', size: 4, opacity: 100 };

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'fdzl-dll-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const resources = path.join(directory, 'resources');
  await mkdir(path.join(resources, 'fix'), { recursive: true });
  await writeFile(path.join(resources, 'fix', 'fdzl_crosshair.dll'), hook);
  await writeFile(path.join(resources, 'fix', 'fdzl_inject.exe'), injector);
  return {
    path: name => path.join(directory, name),
    put: (name, bytes) => writeFile(path.join(directory, name), bytes),
    get: name => readFile(path.join(directory, name)),
    missing: async name => { await assert.rejects(readFile(path.join(directory, name)), { code: 'ENOENT' }); },
    resources,
    install: fix => writeDllCrosshair(directory, design, resources, fix),
    restore: fix => removeDllCrosshair(directory, resources, fix),
  };
}

test('the fix moves the original without overwriting an occupied destination', async t => {
  const f = await setup(t);
  await f.put('dxgi.dll', reshade);
  await f.put('d3d11.dll', Buffer.from('MZ different DLL'));
  await assert.rejects(moveReshadeDll(f.path('dxgi.dll'), f.path('d3d11.dll'), reshade), { code: 'EEXIST' });
  assert.deepEqual(await f.get('dxgi.dll'), reshade);
});

test('an incompatible bundled DLL is rejected before anything is copied into DayZ', async t => {
  const f = await setup(t);
  const fixture = Buffer.from('MZ fixture INCOMPATIBLE');
  const hash = createHash('sha256').update(fixture).digest('hex');
  incompatibleHooks.add(hash);
  t.after(() => incompatibleHooks.delete(hash));
  await writeFile(path.join(f.resources, 'fix', 'fdzl_crosshair.dll'), fixture);
  await assert.rejects(f.install(false), { code: 'FDZL_D3D_UNSUPPORTED' });
  await f.missing('fdzl_crosshair.dll');
  await f.missing('fdzl_inject.exe');
});

test('install fails when the injector is missing from the build', async t => {
  const f = await setup(t);
  await rm(path.join(f.resources, 'fix', 'fdzl_inject.exe'));
  await assert.rejects(f.install(false), /нжектор/u);
  await f.missing('fdzl_crosshair.dll');
});

test('every preset keeps the hooks mode and encodes its native geometry or RGBA pixels', () => {
  const layered = { layers: [{ pixels: 'ff550080' + '00000000'.repeat(rasterSize ** 2 - 1) }] };
  for (const preset of [...Object.values(presets), layered]) {
    const current = availableDesign(normalize({ ...preset, mode: 'hooks' }), false);
    assert.equal(current.mode, 'hooks');
    const config = buildDllJson(legacyGeometry(current));
    if (current.imagePreset || current.layers) {
      assert.equal(config.shape, 4);
      assert.equal(config.pixels.length, rasterSize ** 2 * 8);
      for (const [x, y, width, ink] of rasterSpans(current)) {
        const index = ((y + rasterSize / 2) * rasterSize + x + rasterSize / 2) * 8;
        assert.equal(config.pixels.slice(index, index + width * 8), ink.repeat(width));
      }
    } else if (current.shape === 'chevron') {
      assert.equal(config.shape, 3);
      assert.equal(config.chevronHeight, current.chevronHeight);
    } else {
      assert.equal(config.shape, ['cross', 'dot', 'circle'].indexOf(current.shape));
    }
  }
});

test('the enable flag written to the config toggles crosshair drawing', async t => {
  const f = await setup(t);
  await writeDllJson(f.path(''), legacyGeometry(normalize(design)), { enabled: false });
  assert.equal(JSON.parse(await f.get('fdzl_crosshair.json')).enabled, false);
  await writeDllJson(f.path(''), legacyGeometry(normalize(design)), { enabled: true });
  assert.equal(JSON.parse(await f.get('fdzl_crosshair.json')).enabled, true);
});

test('install places the hook, injector and config in the game folder; restore removes them', async t => {
  const f = await setup(t);
  await f.install(false);
  assert.deepEqual(await f.get('fdzl_crosshair.dll'), hook);
  assert.deepEqual(await f.get('fdzl_inject.exe'), injector);
  assert.equal(JSON.parse(await f.get('fdzl_crosshair.json')).enabled, true);

  await f.restore(false);
  await f.missing('fdzl_crosshair.dll');
  await f.missing('fdzl_inject.exe');
  await f.missing('fdzl_crosshair.json');
});

test('a ReShade d3d11.dll is left untouched by the hooks install and restore', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  await f.install(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  assert.deepEqual(await f.get('fdzl_crosshair.dll'), hook);
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await f.missing('fdzl_crosshair.dll');
});

test('an old hook left in d3d11.dll is migrated back from the backup on install', async t => {
  const f = await setup(t);
  // Legacy install: the hook sat in d3d11.dll with the real ReShade backed up.
  await f.put('d3d11.dll', hook);
  await f.put('fdzl-reshade-backup.dll', reshade);
  await f.install(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await f.missing('fdzl-reshade-backup.dll');
  assert.deepEqual(await f.get('fdzl_crosshair.dll'), hook);
});

test('designToConfig maps colour and opacity into normalised floats', () => {
  const config = designToConfig(normalize({ ...design, color: '#ff8000', opacity: 50 }));
  assert.ok(Math.abs(config.r - 1) < 1e-6);
  assert.ok(Math.abs(config.g - 128 / 255) < 1e-6);
  assert.equal(config.b, 0);
  assert.equal(config.opacity, 0.5);
});
