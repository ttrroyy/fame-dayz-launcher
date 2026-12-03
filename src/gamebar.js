const { execFile } = require('node:child_process');
const { rm, writeFile } = require('node:fs/promises');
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

function installation(refresh = false) {
  if (!refresh && stateQuery && Date.now() < expires) return stateQuery;
  const system = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  expires = Date.now() + 15000;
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
    if (!state?.widget || !process.env.LOCALAPPDATA) return;
    const next = path.join(process.env.LOCALAPPDATA, 'Packages', state.widget, 'LocalState');
    if (folder !== next) lastDesign = undefined;
    folder = next;
  }
  if (!folder) return;
  const image = path.join(folder, 'crosshair.svg');
  const lease = path.join(folder, 'dayz-active');
  try {
    if (design && design !== lastDesign) await replaceCrosshairFile(image, svg(design));
    if (!design) await rm(image, { force: true });
    if (active && design) await writeFile(lease, '');
    else await rm(lease, { force: true });
    lastDesign = design;
  } catch (error) {
    lastDesign = undefined;
    if (error.code !== 'ENOENT') throw error;
  }
  if (!design) folder = undefined;
}

module.exports = { installation, update };
