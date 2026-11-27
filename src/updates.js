const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const ownerRepo = 'ttrroyy/fame-dayz-launcher';
const releasesUrl = 'https://github.com/' + ownerRepo + '/releases';
const releaseEndpoint = 'repos/' + ownerRepo + '/releases/latest';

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
  };
}

async function findRelease(current, distribution) {
  let release;
  try {
    const response = await fetch('https://api.github.com/' + releaseEndpoint, {
      headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5500),
    });
    if (response.ok) release = await response.json();
  } catch {}
  if (!release) {
    try {
      const gh = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI', 'gh.exe');
      const result = await promisify(execFile)(gh, [
        'api', releaseEndpoint,
      ], { timeout: 8500, windowsHide: true });
      release = JSON.parse(result.stdout);
    } catch {}
  }
  return releaseUpdate(release, current, distribution);
}

module.exports = { findRelease, newerThan, releaseUpdate, releasesUrl };
