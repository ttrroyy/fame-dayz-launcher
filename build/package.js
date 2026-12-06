const { copyFile, mkdir, mkdtemp, rm } = require('node:fs/promises');
const path = require('node:path');

async function build() {
  const { packager } = await import('@electron/packager');
  const root = path.join(__dirname, '..');
  const dist = path.join(root, 'dist');
  await mkdir(dist, { recursive: true });
  const staging = await mkdtemp(path.join(dist, 'package-'));
  try {
    const fix = path.join(staging, 'fix');
    await mkdir(fix);
    for (const archive of ['BattlEye.zip', 'Shaders.zip', 'fdzl_crosshair.dll', 'fdzl_inject.exe']) {
      await copyFile(path.join(root, 'fix', archive), path.join(fix, archive));
    }

    await packager({
      dir: root, name: 'FDZL', platform: 'win32', arch: 'x64',
      out: process.argv[2] ? path.resolve(process.argv[2]) : dist,
      overwrite: true, icon: path.join(root, 'src', 'fdzl.ico'),
      asar: { unpack: '*.node' },
      ignore: [/^\/(?:test|dist|fix|gamebar)(?:\/|$)/, /^\/FDZL-.*\.zip$/],
      extraResource: fix,
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
