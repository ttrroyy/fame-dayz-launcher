const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { writeDllCrosshair, removeDllCrosshair, moveReshadeDll, buildDllJson, writeDllJson, designToConfig, incompatibleHooks } = require('../src/crosshair-dll');
const { availableDesign, legacyGeometry, normalize, presets, rasterSize, rasterSpans } = require('../src/crosshair');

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
    resources,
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

test('an incompatible bundled DLL is rejected before it is copied into DayZ', async t => {
  const f = await setup(t);
  const fixture = Buffer.from('MZ fixture INCOMPATIBLE');
  const hash = createHash('sha256').update(fixture).digest('hex');
  incompatibleHooks.add(hash);
  t.after(() => incompatibleHooks.delete(hash));
  await writeFile(path.join(f.resources, 'fix', 'fdzl_crosshair.dll'), fixture);
  await assert.rejects(f.install(false), { code: 'FDZL_D3D_UNSUPPORTED' });
  await assert.rejects(f.get('d3d11.dll'), { code: 'ENOENT' });
});

test('every preset keeps D3D mode and encodes its native geometry or RGBA pixels', () => {
  const layered = { layers: [{ pixels: 'ff550080' + '00000000'.repeat(rasterSize ** 2 - 1) }] };
  for (const preset of [...Object.values(presets), layered]) {
    const design = availableDesign(normalize({ ...preset, mode: 'dll' }), false);
    assert.equal(design.mode, 'dll');
    const config = buildDllJson(legacyGeometry(design));
    if (design.imagePreset || design.layers) {
      assert.equal(config.shape, 4);
      assert.equal(config.pixels.length, rasterSize ** 2 * 8);
      for (const [x, y, width, ink] of rasterSpans(design)) {
        const index = ((y + rasterSize / 2) * rasterSize + x + rasterSize / 2) * 8;
        assert.equal(config.pixels.slice(index, index + width * 8), ink.repeat(width));
      }
    } else if (design.shape === 'chevron') {
      assert.equal(config.shape, 3);
      assert.equal(config.chevronHeight, design.chevronHeight);
    } else {
      assert.equal(config.shape, ['cross', 'dot', 'circle'].indexOf(design.shape));
    }
  }
});

test('ordinary restore preserves ReShade and hooks restore the original to the current fix setting', async t => {
  const f = await setup(t);
  // ReShade in d3d11.dll; no hook yet → restore is a no-op
  await f.put('d3d11.dll', reshade);
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);

  // Install (reshadeFix=true): hook → dxgi.dll, ReShade backed up from d3d11.dll
  await f.install(true);
  assert.deepEqual(await f.get('dxgi.dll'), hook);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);
  await assert.rejects(f.get('d3d11.dll'), { code: 'ENOENT' });

  // Restore (reshadeFix=false): hook removed, backup → dxgi.dll
  await f.restore(false);
  assert.deepEqual(await f.get('dxgi.dll'), reshade);
  await assert.rejects(f.get('fdzl-reshade-backup.dll'), { code: 'ENOENT' });

  // Install (reshadeFix=false): hook → dxgi.dll (replacing ReShade)
  await f.install(false);
  assert.deepEqual(await f.get('dxgi.dll'), hook);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);

  // Restore (reshadeFix=true): hook removed, backup → d3d11.dll
  await f.restore(true);
  assert.deepEqual(await f.get('d3d11.dll'), reshade);
  await assert.rejects(f.get('dxgi.dll'), { code: 'ENOENT' });
});

test('startup recovery keeps the backup if the restoration path was replaced', async t => {
  const f = await setup(t);
  await f.put('d3d11.dll', reshade);
  await f.install(true);
  // After install: dxgi.dll=hook, backup=reshade, d3d11.dll=gone
  assert.deepEqual(await f.get('dxgi.dll'), hook);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);

  // Someone replaces the restoration target (d3d11.dll for reshadeFix=true)
  await f.put('d3d11.dll', foreign);
  await assert.rejects(f.restore(true), /уже занят/u);
  assert.deepEqual(await f.get('d3d11.dll'), foreign);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), reshade);

  // Re-install: foreign DLL backed up, hook reinstalled
  await f.install(true);
  assert.deepEqual(await f.get('dxgi.dll'), hook);
  assert.deepEqual(await f.get('fdzl-reshade-backup.dll'), foreign);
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
  // Interrupted state: backup exists, dxgi.dll has the original (not our hook)
  await f.put('fdzl-reshade-backup.dll', reshade);
  await f.put('dxgi.dll', reshade);
  // First restore: backup → d3d11.dll, dxgi.dll cleaned up
  await f.restore(true);
  // Second restore: idempotent no-op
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
