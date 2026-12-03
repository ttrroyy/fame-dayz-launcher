const { execFile } = require('node:child_process');
const { readFile, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { replaceCrosshairFile } = require('./crosshair-session');
const { svg } = require('./crosshair');

const exec = promisify(execFile);
const widgetName = 'FameDayZLauncher.GameBar';
let stateQuery;
let expires = 0;
let folder;
let lastDesign;
let lastActive = false;

function localState(widget) {
  return widget && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Packages', widget, 'LocalState');
}

function installation(refresh = false) {
  if (!refresh && stateQuery && Date.now() < expires) return stateQuery;
  const system = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  expires = Date.now() + 60000;
  stateQuery = exec(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference = 'Stop'; Get-AppxPackage -Name Microsoft.XboxGamingOverlay | Select-Object -First 1 -ExpandProperty PackageFamilyName; ` +
    `Get-AppxPackage -Name ${widgetName} | Select-Object -First 1 -ExpandProperty PackageFamilyName`],
  { windowsHide: true, timeout: 8000 }).then(({ stdout }) => {
    const packages = stdout.trim().split(/\s+/u);
    return {
      gameBar: packages.includes('Microsoft.XboxGamingOverlay_8wekyb3d8bbwe'),
      widget: packages.find(name => /^FameDayZLauncher\.GameBar_[a-z0-9]{13}$/iu.test(name)) ?? null,
    };
  }).catch(() => {
    expires = 0;
    return null;
  });
  return stateQuery;
}

async function update(design, active) {
  if (design) {
    const state = await installation();
    const next = localState(state?.widget);
    if (!next) return;
    if (folder !== next) {
      lastDesign = undefined;
      lastActive = true;
    }
    folder = next;
  }
  if (!folder) return;
  const image = path.join(folder, 'crosshair.svg');
  const lease = path.join(folder, 'dayz-active');
  try {
    if (design && design !== lastDesign) await replaceCrosshairFile(image, svg(design));
    if (!design) await rm(image, { force: true });
    if (active && design) await writeFile(lease, '');
    else if (lastActive || !design) await rm(lease, { force: true });
    lastDesign = design;
    lastActive = Boolean(active && design);
  } catch (error) {
    lastDesign = undefined;
    if (error.code !== 'ENOENT') throw error;
  }
  if (!design) folder = undefined;
}

async function status(refresh = false) {
  const installed = await installation(refresh);
  const folder = localState(installed?.widget);
  if (!folder) return installed;
  const file = path.join(folder, 'widget-status.json');
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs < 3500 && info.size < 256) {
      const { pinned, clickThrough } = JSON.parse(await readFile(file, 'utf8'));
      if (typeof pinned === 'boolean' && typeof clickThrough === 'boolean') {
        return { ...installed, running: true, pinned, clickThrough };
      }
    }
  } catch (error) {
    // The widget may be starting or rewriting its status.
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return { ...installed, running: false };
}

module.exports = { installation, status, update };
