const { readFile, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { replaceCrosshairFile } = require('./crosshair-session');
const { installation } = require('./gamebar');
const { gameBarWidth } = require('./killfeed-layout');

async function widgetState(file) {
  const info = await stat(file).catch(() => null);
  if (!info || info.size > 1024 || Date.now() - info.mtimeMs > 3000) return null;
  const value = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  if (!value || typeof value.session !== 'string' || typeof value.foreground !== 'boolean' ||
      typeof value.visible !== 'boolean' || !Number.isSafeInteger(value.scroll) ||
      !Number.isFinite(value.width) || !Number.isFinite(value.height) ||
      value.width < 1 || value.height < 1 || value.width > 1400 || value.height > 1200) return null;
  return value;
}

function createKillfeedGameBar(findInstallation = installation, localAppData = process.env.LOCALAPPDATA) {
  let folder;
  let worker;
  let clearing = false;
  let generation = 0;
  let nextTick = 0;
  let lastWidget;
  let lastImage;
  let leaseAt = 0;

  async function expire() {
    if (!folder || !leaseAt) return;
    await rm(path.join(folder, 'killfeed-active'), { force: true });
    leaseAt = 0;
  }

  async function refresh(view, game, run) {
    if (!folder) {
      const { widget } = await findInstallation() || {};
      if (!widget || !localAppData || run !== generation) return;
      folder = path.join(localAppData, 'Packages', widget, 'LocalState');
    }
    const state = await widgetState(path.join(folder, 'killfeed-widget.json'));
    if (run !== generation) return;
    if (!state?.visible || (!game && !state.foreground)) {
      await expire();
      return;
    }
    const resumed = !leaseAt || lastWidget?.session !== state.session;
    if (resumed) lastImage = undefined;
    const delta = lastWidget?.session === state.session ? state.scroll - lastWidget.scroll : 0;
    const bounds = view.getBounds();
    const width = Math.round(state.width);
    const height = Math.round(state.height);
    if (bounds.width !== width || bounds.height !== height) view.setSize(width, height);
    const contents = view.webContents;
    if (resumed || delta || state.foreground !== view.killfeedReading || bounds.width !== width) {
      await contents.executeJavaScript(`(() => {
        const root = document.documentElement;
        root.style.setProperty('--fdzl-width-stretch', ${width / gameBarWidth});
        const list = document.querySelector('[class*="Chat_messages__"]');
        if (${Boolean(delta)} && list) {
          root.classList.add('fdzl-killfeed-reading');
          list.scrollTop += ${Math.max(-12000, Math.min(delta, 12000))};
          list.dispatchEvent(new Event('scroll'));
        }
        root.classList.toggle('fdzl-killfeed-reading', ${state.foreground});
      })()`);
      view.killfeedReading = state.foreground;
    }
    lastWidget = state;
    if (run !== generation || view.isDestroyed()) return;
    const image = await contents.capturePage(undefined, { stayHidden: true });
    if (run !== generation || image.isEmpty()) return;
    const png = image.toPNG();
    if (!lastImage?.equals(png)) {
      await replaceCrosshairFile(path.join(folder, 'killfeed.png'), png);
      lastImage = png;
    }
    if (run !== generation || Date.now() - leaseAt < 700) return;
    await writeFile(path.join(folder, 'killfeed-active'), '');
    leaseAt = Date.now();
  }

  return {
    tick(view, game) {
      if (worker || clearing || Date.now() < nextTick) return;
      nextTick = Date.now() + (folder ? 250 : 1500);
      worker = refresh(view, game, generation).catch(() => {
        lastImage = undefined;
      }).finally(() => { worker = undefined; });
    },
    async clear() {
      if (clearing || (!worker && !folder)) return;
      clearing = true;
      generation++;
      await worker;
      const previousFolder = folder;
      folder = undefined;
      leaseAt = 0;
      lastImage = undefined;
      lastWidget = undefined;
      nextTick = 0;
      if (previousFolder) await Promise.all(['killfeed.png', 'killfeed-active']
        .map(name => rm(path.join(previousFolder, name), { force: true }).catch(() => {})));
      clearing = false;
    },
  };
}

module.exports = createKillfeedGameBar;
