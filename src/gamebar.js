const { execFile } = require('node:child_process');
const { readFile, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { replaceCrosshairFile } = require('./crosshair-session');
const { svg } = require('./crosshair');

const exec = promisify(execFile);
const widgetName = 'FameDayZLauncher.GameBar';
const failedQueryMs = 15_000;
const foundWidgetMs = 10 * 60_000;
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const installerPath = path.join(process.resourcesPath || '', 'gamebar-widget', 'Add-AppDevPackage.ps1');
let stateQuery;
let installing;
let expires = 0;
let folder;
let lastDesign;
let lastActive = false;

function localState(widget) {
  return widget && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Packages', widget, 'LocalState');
}

function installation(refresh = false) {
  if (!refresh && stateQuery && Date.now() < expires) return stateQuery;
  expires = Date.now() + 60000;
  stateQuery = exec(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference = 'Stop'; Get-AppxPackage -Name Microsoft.XboxGamingOverlay | Select-Object -First 1 -ExpandProperty PackageFamilyName; ` +
    `Get-AppxPackage -Name ${widgetName} | Sort-Object Version -Descending | Select-Object -First 1 | ` +
    `ForEach-Object { $_.PackageFamilyName; $_.Version.ToString() }`],
  { windowsHide: true, timeout: 8000 }).then(({ stdout }) => {
    const packages = stdout.trim().split(/\s+/u);
    const result = {
      gameBar: packages.includes('Microsoft.XboxGamingOverlay_8wekyb3d8bbwe'),
      widget: packages.find(name => /^FameDayZLauncher\.GameBar_[a-z0-9]{13}$/iu.test(name)) ?? null,
      widgetVersion: packages.find(value => /^\d{1,5}(?:\.\d{1,5}){3}$/u.test(value)) ?? null,
    };
    // The query starts PowerShell, so do not repeat it every minute during a game.
    if (result.widget) expires = Date.now() + foundWidgetMs;
    return result;
  }).catch(() => {
    expires = Date.now() + failedQueryMs;
    return null;
  });
  return stateQuery;
}

function supportsKillfeed(state) {
  if (!state?.widget || !state.widgetVersion) return false;
  const [major, minor, build] = state.widgetVersion.split('.').map(Number);
  return major > 1 || major === 1 && (minor > 0 || build >= 3);
}

async function setupStatus(refresh) {
  const [state, installer] = await Promise.all([status(refresh), stat(installerPath).catch(() => null)]);
  if (!state) return null;
  return { ...state, supportsKillfeed: supportsKillfeed(state), installerAvailable: Boolean(installer?.isFile()),
    installing: Boolean(installing) };
}

function installWidget() {
  installing ??= (async () => {
    const state = await setupStatus(true);
    if (!state?.gameBar) throw new Error('gameBarMissing');
    if (state.supportsKillfeed) return;
    if (!state.installerAvailable) throw new Error('gameBarInstallerUnavailable');
    const quotedScript = "'" + installerPath.replaceAll("'", "''") + "'";
    const launch = `$ErrorActionPreference = 'Stop'; $scriptPath = ${quotedScript}; ` +
      `$process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') ` +
      `-ArgumentList ('-NoProfile -File "' + $scriptPath + '"') -WindowStyle Normal -Wait -PassThru; exit $process.ExitCode`;
    const encoded = Buffer.from(launch, 'utf16le').toString('base64');
    try { await exec(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true }); }
    catch { /* The installation status distinguishes a cancelled or failed wizard from a completed upgrade. */ }
    if (!supportsKillfeed(await installation(true))) throw new Error('gameBarInstallIncomplete');
  })().finally(() => { installing = undefined; });
  return installing;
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

module.exports = { installation, status, setupStatus, supportsKillfeed, installWidget, update };
