const { test } = require('node:test');
const assert = require('node:assert/strict');
const process = require('node:process');
const child = require('node:child_process');
const { mkdir, mkdtemp, readFile, rm, utimes, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { availableDesign, normalize, presets, rasterSize, svg } = require('../src/crosshair');

test('Game Bar receives the same SVG as the external overlay and hides after focus changes', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'fdzl-widget-'));
  const local = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = root;
  t.after(async () => {
    if (local === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = local;
    await rm(root, { recursive: true, force: true });
  });
  const widget = 'FameDayZLauncher.GameBar_0123456789abc';
  const resources = process.resourcesPath;
  process.resourcesPath = path.join(root, "preview's resources");
  t.after(() => {
    if (resources === undefined) delete process.resourcesPath;
    else process.resourcesPath = resources;
  });
  const installerFolder = path.join(process.resourcesPath, 'gamebar-widget');
  await mkdir(installerFolder, { recursive: true });
  await writeFile(path.join(installerFolder, 'Add-AppDevPackage.ps1'), '# fixture');
  const execFile = child.execFile;
  let gameBar;
  let version = '1.0.2.0';
  let installs = 0;
  let approved = false;
  try {
    child.execFile = (_file, _args, _options, callback) =>
      callback(null, 'Microsoft.XboxGamingOverlay_8wekyb3d8bbwe\r\n' + widget);
    // The real execFile resolves to { stdout }; replace its custom promisify result too.
    child.execFile[Symbol.for('nodejs.util.promisify.custom')] = async (_file, args) => {
      if (args.includes('-EncodedCommand')) {
        installs++;
        const command = Buffer.from(args.at(-1), 'base64').toString('utf16le');
        assert.match(command, /preview''s resources/u);
        assert.match(command, /-WindowStyle Normal -Wait/u);
        assert.doesNotMatch(command, /-Force|-ExecutionPolicy/u);
        if (approved) version = '1.0.3.0';
        else throw new Error('Installer cancelled');
      }
      return { stdout: 'Microsoft.XboxGamingOverlay_8wekyb3d8bbwe\r\n' + widget + '\r\n' + version };
    };
    gameBar = require('../src/gamebar');
  } finally {
    child.execFile = execFile;
  }
  const previous = { gameBar: true, widget, widgetVersion: version };
  assert.deepEqual(await gameBar.installation(), previous);
  const folder = path.join(root, 'Packages', widget, 'LocalState');
  const read = name => readFile(path.join(folder, name), 'utf8');
  await gameBar.update(normalize({ mode: 'gamebar' }), true);
  await mkdir(folder, { recursive: true });
  assert.deepEqual(await gameBar.status(), { ...previous, running: false });
  const statusFile = path.join(folder, 'widget-status.json');
  await writeFile(statusFile, '{"pinned":true,"clickThrough":false}');
  assert.deepEqual(await gameBar.status(), { ...previous, running: true, pinned: true, clickThrough: false });
  const stale = new Date(Date.now() - 10_000);
  await utimes(statusFile, stale, stale);
  assert.deepEqual(await gameBar.status(), { ...previous, running: false });

  const layers = [{ pixels: 'ff550080' + '00000000'.repeat(rasterSize ** 2 - 1) }];
  for (const preset of [...Object.values(presets), { layers }]) {
    const design = normalize({ ...preset, mode: 'gamebar' });
    assert.equal(availableDesign(design, false), design);
    await gameBar.update(design, true);
    assert.equal(await read('crosshair.svg'), svg({ ...design, mode: 'overlay' }));
  }
  assert.equal(await read('dayz-active'), '');
  await gameBar.update(normalize({ mode: 'gamebar' }), false);
  await assert.rejects(read('dayz-active'), { code: 'ENOENT' });
  await gameBar.update(null, false);
  await assert.rejects(read('crosshair.svg'), { code: 'ENOENT' });
  assert.deepEqual(await gameBar.setupStatus(false), { ...previous, running: false, supportsKillfeed: false,
    installerAvailable: true, installing: false });
  await assert.rejects(gameBar.installWidget(), { message: 'gameBarInstallIncomplete' });
  approved = true;
  await Promise.all([gameBar.installWidget(), gameBar.installWidget()]);
  assert.equal((await gameBar.setupStatus(false)).supportsKillfeed, true);
  await gameBar.installWidget();
  assert.equal(installs, 2);
});
