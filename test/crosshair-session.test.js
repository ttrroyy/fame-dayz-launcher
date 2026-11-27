const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { crosshairSession, changeCrosshairSession } = require('../src/crosshair-session');
const { writeReshadeCrosshair, updateReshadeCrosshair, removeReshadeCrosshair } = require('../src/crosshair-reshade');

const design = mode => ({ mode, size: 4 });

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
  const shader = path.join(directory, 'reshade-shaders', 'fdzl_xhair.fx');
  const effect = { shape: 'dot', size: 5, gap: 4, thickness: 1, stretch: 100, color: '#ffffff', opacity: 80 };
  await writeReshadeCrosshair(directory, effect);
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
