const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { prepareGameVideo, videoConfig } = require('../src/dayz-video');

const mode = { width: 1920, height: 1080 };

test('a missing DayZ.cfg is created with the requested settings and kept afterwards', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fdzl-video-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'nested', 'DayZ.cfg');
  const undo = await prepareGameVideo(file, 'windowed', mode);
  const created = await readFile(file, 'latin1');
  assert.match(created, /WindowedMode=3;/);
  assert.match(created, /Resolution_W=1920;/);
  await undo();
  assert.equal(await readFile(file, 'latin1'), created);
});

test('fullscreen override updates display and render dimensions without touching window bounds', () => {
  const updated = videoConfig('Windowed=1;\r\nWindowWidth=800;\r\n', 'fullscreen', mode);
  assert.equal(updated, 'Windowed=0;\r\nWindowWidth=800;\r\nWindowedMode=0;\r\n' +
    'Resolution_W=1920;\r\nResolution_H=1080;\r\nRender_W=1920;\r\nRender_H=1080;\r\n');
});

test('borderless override restores its settings after DayZ rewrites its config', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fdzl-video-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'DayZ.cfg');
  const original = 'Windowed=0;\r\nResolution_W=2560;\r\nResolution_H=1440;\r\ngamma=1;\r\n';
  await writeFile(file, original);

  const undoCanceledLaunch = await prepareGameVideo(file, 'windowed', mode);
  assert.match(await readFile(file, 'utf8'), /WindowedMode=3;\r\n/);
  await undoCanceledLaunch();
  assert.equal(await readFile(file, 'utf8'), original);

  const undo = await prepareGameVideo(file, 'windowed', mode);
  const rewritten = (await readFile(file, 'utf8'))
    .replace('Resolution_W=1920;', 'Resolution_W = 1920 ;')
    .replace('WindowWidth=1920;', 'WindowWidth=1280;')
    .replace('gamma=1;', 'gamma=2;');
  await writeFile(file, rewritten);
  await undo();
  assert.equal(await readFile(file, 'utf8'),
    'Windowed=0;\r\nResolution_W = 2560;\r\nResolution_H=1440;\r\ngamma=2;\r\nWindowWidth=1280;\r\n');
});
