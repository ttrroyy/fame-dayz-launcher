const { copyFile, writeFile, rm } = require('node:fs/promises');
const path = require('node:path');

function designToConfig(design) {
  const hex = design.color || '#f5f5f5';
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return {
    enabled: true,
    shape: design.shape === 'cross' ? 0 : design.shape === 'dot' ? 1 : 2,
    size: design.size,
    gap: design.gap,
    thickness: design.thickness,
    stretch: design.stretch,
    r, g, b,
    opacity: design.opacity / 100,
    outline: design.outline !== false,
  };
}

async function writeDllCrosshair(directory, design, resourcesPath) {
  if (!directory) return;
  const dllSource = path.join(resourcesPath, 'fix', 'fdzl_crosshair.dll');
  const dllTarget = path.join(directory, 'd3d11.dll');
  await copyFile(dllSource, dllTarget);
  const config = designToConfig(design);
  const configPath = path.join(directory, 'fdzl_crosshair.json');
  await writeFile(configPath, JSON.stringify(config, null, 2), 'utf8');
}

async function removeDllCrosshair(directory) {
  if (!directory) return;
  await rm(path.join(directory, 'd3d11.dll'), { force: true }).catch(() => {});
  await rm(path.join(directory, 'fdzl_crosshair.json'), { force: true }).catch(() => {});
}

module.exports = { designToConfig, writeDllCrosshair, removeDllCrosshair };
