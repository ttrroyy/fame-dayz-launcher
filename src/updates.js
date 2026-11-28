const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const path = require('node:path');

const ownerRepo = 'ttrroyy/fame-dayz-launcher';
const releasesUrl = 'https://github.com/' + ownerRepo + '/releases';
const releaseEndpoint = 'https://api.github.com/repos/' + ownerRepo + '/releases';

function versionParts(version) {
  const match = typeof version === 'string' && /^v?(\d+)\.(\d+)(?:\.(\d+))?$/u.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] || 0)] : undefined;
}

function displayVersion(parts) {
  return (parts[2] === 0 ? parts.slice(0, 2) : parts).join('.');
}

function newerThan(next, current) {
  const first = versionParts(next);
  const second = versionParts(current);
  if (!first || !second) return false;
  for (let index = 0; index < first.length; index++) {
    if (first[index] !== second[index]) return first[index] > second[index];
  }
  return false;
}

function releaseUpdate(release, current, distribution) {
  const currentParts = versionParts(current);
  const tag = release?.tag_name;
  const latestParts = versionParts(tag);
  const valid = latestParts && !release.draft && !release.prerelease;
  const available = Boolean(valid && newerThan(tag, current));
  const version = tag?.replace?.(/^v/u, '');
  const suffix = distribution === 'setup' ? '-setup-x64.exe' : '-portable-win-x64.zip';
  const filenames = valid ? [version, latestParts.join('.'), displayVersion(latestParts)]
    .map(value => 'FDZL-' + value + suffix) : [];
  const asset = available && Array.isArray(release.assets) &&
    release.assets.find(item => filenames.includes(item?.name));
  return {
    current: currentParts ? displayVersion(currentParts) : current,
    latest: valid ? displayVersion(latestParts) : null,
    available,
    notes: valid && typeof release.body === 'string' ? release.body.trim() : '',
    downloadUrl: asset ? releasesUrl + '/download/' + encodeURIComponent(tag) + '/' + encodeURIComponent(asset.name) : null,
    asset: asset ? { tag, name: asset.name, digest: asset.digest } : null,
  };
}

async function findRelease(current, distribution) {
  const releases = [];
  const signal = AbortSignal.timeout(5500);
  try {
    for (let page = 1; ; page++) {
      const response = await fetch(releaseEndpoint + '?per_page=100&page=' + page, {
        headers: { Accept: 'application/vnd.github+json' }, signal,
      });
      if (!response.ok) break;
      const batch = await response.json();
      if (!Array.isArray(batch)) break;
      releases.push(...batch.filter(release => versionParts(release?.tag_name) &&
        !release.draft && !release.prerelease && !newerThan('0.1.0', release.tag_name)));
      if (batch.length < 100) break;
    }
  } catch {}
  releases.sort((first, second) => newerThan(first.tag_name, second.tag_name) ? -1 :
    newerThan(second.tag_name, first.tag_name) ? 1 : 0);
  const history = releases.flatMap(release => {
    const notes = typeof release.body === 'string' ? release.body.trim() : '';
    return notes ? [{ version: versionParts(release.tag_name).join('.'), notes }] : [];
  });
  return { ...releaseUpdate(releases[0], current, distribution), history };
}

async function launchUpdate({ asset, downloadUrl }, executable, installed) {
  if (!/^sha256:[a-f0-9]{64}$/u.test(asset.digest || '')) throw new Error('Missing update checksum');
  const folder = await mkdtemp(path.join(tmpdir(), 'fdzl-update-'));
  const destination = path.join(folder, asset.name);
  try {
    const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(600_000) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('GitHub download failed (' + response.status + ')');
    }
    await pipeline(response.body, createWriteStream(destination, { flags: 'wx' }));
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(destination)) hash.update(chunk);
    if ('sha256:' + hash.digest('hex') !== asset.digest) throw new Error('Update checksum mismatch');

    const script = await readFile(path.join(__dirname, 'apply-update.ps1'), 'utf8');
    await writeFile(path.join(folder, 'apply-update.ps1'), script, { flag: 'wx' });
    const command = "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'apply-update.ps1'))))";
    const encoded = Buffer.from(command, 'utf16le').toString('base64');
    const powershell = '""%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" ' +
      '-NoProfile -NonInteractive -EncodedCommand ' + encoded + '"';
    // Windows PowerShell needs a console to run after FDZL exits.
    const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    const updater = spawn(cmd, ['/d', '/s', '/c', powershell], {
      cwd: folder, detached: true, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',
      env: { ...process.env, FDZL_UPDATE_PID: String(process.pid), FDZL_UPDATE_FILE: destination,
        FDZL_UPDATE_EXE: executable, FDZL_UPDATE_INSTALLED: installed ? '1' : '' },
    });
    await once(updater, 'spawn');
    updater.unref();
  } catch (error) {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { findRelease, launchUpdate, newerThan, releaseUpdate, releasesUrl };
