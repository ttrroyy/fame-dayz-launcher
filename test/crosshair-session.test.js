const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { crosshairSession, changeCrosshairSession, overlayDesign } = require('../src/crosshair-session');
const { generateShader, writeReshadeCrosshair, updateReshadeCrosshair, removeReshadeCrosshair } = require('../src/crosshair-reshade');
const { buildDllJson } = require('../src/crosshair-dll');
const { fromStored, legacyGeometry, normalize, presets, svg } = require('../src/crosshair');

const design = mode => ({ mode, size: 4 });

test('the DayZ preset uses a wider horizontal gap in the overlay and ReShade', () => {
  const previous = { ...presets.dayz, horizontalSize: 3.25, horizontalGap: 1.75, mode: 'reshade' };
  const migrated = fromStored(previous);
  assert.deepEqual(migrated, normalize({ ...presets.dayz, mode: 'reshade' }));
  assert.equal(fromStored({ ...previous, color: '#ff0000' }).horizontalGap, 1.75);
  assert.match(svg(migrated), /M-5 0H-2 M2 0H5 M0 -3V-1 M0 1V3/u);
  const shader = generateShader(legacyGeometry(migrated));
  assert.match(shader, /^#define XHAIR_GAP 1$/mu);
  assert.match(shader, /^#define XHAIR_GAP_X 2$/mu);
});

test('a stale overlay cannot draw when the selected mode or active session uses a hook', () => {
  const current = design('overlay');
  const staleSession = crosshairSession(current, true);
  assert.equal(overlayDesign(current, true, staleSession), current);
  assert.equal(overlayDesign(current, false, staleSession), null);
  for (const mode of ['dll', 'reshade']) {
    assert.equal(overlayDesign(design(mode), true, staleSession), null);
    assert.equal(overlayDesign(current, true, { ...staleSession, native: mode }), null);
  }
});

test('all crosshair shapes produce valid render parameters at minimum and maximum sizes', () => {
  for (const [index, shape] of ['cross', 'dot', 'circle'].entries()) {
    for (const size of [0.25, 44]) {
      const edited = normalize({ shape, size, thickness: 0.25, linkAxes: false, horizontalSize: 44 });
      const legacy = legacyGeometry(edited);
      const markup = svg(edited);
      assert.match(markup, shape === 'cross' ? /<path/u : /<circle/u);
      assert.doesNotMatch(markup, /\b(?:undefined|NaN|Infinity)\b/u);
      for (const enabled of [true, false]) {
        const shader = generateShader(shape === 'dot' ? edited : legacy, enabled);
        const macros = new Map(Array.from(shader.matchAll(/^#define (XHAIR_\w+) (.+)$/gmu),
          ([, name, value]) => [name, value]));
        for (const key of ['SHAPE', 'SIZE', 'GAP', 'THICKNESS', 'STRETCH', 'R', 'G', 'B', 'OPACITY', 'OUTLINE']) {
          assert.ok(Number.isFinite(Number(macros.get('XHAIR_' + key))), `${shape} at ${size}: ${key}`);
        }
        assert.equal(Number(macros.get('XHAIR_SHAPE')), index);
        assert.equal(Number(macros.get('XHAIR_OPACITY')), Number(enabled));
        const config = JSON.parse(JSON.stringify(buildDllJson(legacy, { enabled })));
        assert.equal(config.shape, index);
        assert.equal(config.enabled, enabled);
        for (const key of ['size', 'gap', 'thickness', 'stretch', 'r', 'g', 'b', 'opacity']) {
          assert.ok(Number.isFinite(config[key]), `${shape} at ${size}: ${key}`);
        }
      }
    }
  }
});

test('an overlay can be changed and disabled while native mode changes wait', () => {
  const overlay = design('overlay');
  const edited = { ...overlay, size: 8 };
  let active = crosshairSession(overlay, true);
  active = changeCrosshairSession(active, crosshairSession(edited, true), true);
  assert.equal(active.overlay, edited);
  const next = crosshairSession(design('dll'), true);
  assert.deepEqual(changeCrosshairSession(active, next, true), { native: null, overlay: edited });
  assert.deepEqual(changeCrosshairSession(active, next, false), { native: null, overlay: null });
});

test('a native crosshair stays in place until DayZ exits, without drawing a second overlay', () => {
  for (const mode of ['dll', 'reshade']) {
    const active = crosshairSession(design(mode), true);
    const overlay = design('overlay');
    assert.deepEqual(changeCrosshairSession(active, crosshairSession(overlay, true), true), active);
    assert.deepEqual(changeCrosshairSession(active, crosshairSession(overlay, false), false), active);
  }
});

test('reloading the FDZL ReShade effect supports disabling it without removing the shader', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fdzl-shader-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const shader = path.join(directory, 'reshade-shaders', 'Shaders', 'fdzl_xhair.fx');
  const oldShader = path.join(directory, 'reshade-shaders', 'fdzl_xhair.fx');
  const effect = normalize({ shape: 'dot', size: 44, gap: 4, thickness: 1, color: '#ffffff', opacity: 80 });
  await writeReshadeCrosshair(directory, effect);
  await writeFile(oldShader, await readFile(shader));
  await writeReshadeCrosshair(directory, effect);
  await assert.rejects(readFile(oldShader), { code: 'ENOENT' });
  const initial = await readFile(shader, 'utf8');
  assert.match(initial, /technique fdzlCrosshair < enabled = true; nosave = true; >/u);
  assert.match(initial, /#define XHAIR_SIZE 44\r?\n/u);
  assert.match(initial, /#define XHAIR_STRETCH 100\r?\n/u);
  assert.doesNotMatch(initial, /\b(?:undefined|NaN)\b/u);
  await updateReshadeCrosshair(directory, { ...effect, size: 9 }, false);
  const disabled = await readFile(shader, 'utf8');
  assert.match(disabled, /#define XHAIR_SIZE 9\r?\n/u);
  assert.match(disabled, /#define XHAIR_OPACITY 0\.0000/u);
  await updateReshadeCrosshair(directory, effect, true);
  assert.match(await readFile(shader, 'utf8'), /#define XHAIR_OPACITY 0\.8000/u);
  await writeFile(shader, 'an unrelated shader');
  await assert.rejects(writeReshadeCrosshair(directory, effect), /распознать эффект/u);
  await assert.rejects(updateReshadeCrosshair(directory, effect, false), /распознать эффект/u);
  await removeReshadeCrosshair(directory);
  assert.equal(await readFile(shader, 'utf8'), 'an unrelated shader');
});
