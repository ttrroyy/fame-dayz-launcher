const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { readHotkey, restoreHotkey } = require('../src/reshade-hotkey');

test('the saved ReShade key returns after ReShade was reinstalled and is not rewritten when it matches', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fdzl-hotkey-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ReShade.ini');

  assert.equal(await restoreHotkey(directory, 220), true); // no ReShade.ini yet
  assert.equal(await readHotkey(directory), 220);

  const fresh = '\uFEFF[GENERAL]\r\nEffectSearchPaths=.\\Shaders\\**\r\n\r\n[INPUT]\r\nGamepadNavigation=0\r\nKeyOverlay=36,0,0,0\r\n';
  await writeFile(file, fresh);
  assert.equal(await restoreHotkey(directory, 220), true);
  assert.equal(await readFile(file, 'utf8'), fresh.replace('=36,', '=220,'));

  await writeFile(file, '[INPUT]\r\nKeyOverlay=220,1,0,0\r\n');
  assert.equal(await restoreHotkey(directory, 220), false);
  assert.equal(await readFile(file, 'utf8'), '[INPUT]\r\nKeyOverlay=220,1,0,0\r\n');
});
