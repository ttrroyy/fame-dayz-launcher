const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const ownerRepo = 'ttrroyy/fame-dayz-launcher';
const releasesUrl = 'https://github.com/' + ownerRepo + '/releases';

function versionParts(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  return match?.slice(1).map(Number);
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

async function findRelease(current) {
  let tag;
  try {
    const response = await fetch('https://api.github.com/repos/' + ownerRepo + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5500),
    });
    if (response.ok) tag = (await response.json()).tag_name;
  } catch {}
  if (!tag) {
    try {
      const gh = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI', 'gh.exe');
      const result = await promisify(execFile)(gh, [
        'release', 'view', '--repo', ownerRepo, '--json', 'tagName,isDraft,isPrerelease',
      ], { timeout: 8500, windowsHide: true });
      const release = JSON.parse(result.stdout);
      if (!release.isDraft && !release.isPrerelease) tag = release.tagName;
    } catch {}
  }
  const valid = typeof tag === 'string' && Boolean(versionParts(tag));
  return { current, latest: valid ? tag.replace(/^v/u, '') : null, available: valid && newerThan(tag, current) };
}

module.exports = { findRelease, newerThan, releasesUrl };
