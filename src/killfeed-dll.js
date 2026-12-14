const { app, screen } = require('electron');
const path = require('node:path');
const koffi = require('koffi');

let native;
function load() {
  if (!native) {
    const base = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
    const library = koffi.load(path.join(base, 'fix', 'fdzl_killfeed.dll'));
    native = {
      paint: library.func('int PaintFeed(unsigned int, const void *, int, int, int, int, int)'),
      close: library.func('void CloseFeed(unsigned int)'),
    };
  }
  return native;
}

module.exports = function createNativeFeed(index = 0) {
  let generation = 0;
  let active = false;
  let pending = false;
  let previous;
  let lastPaint = 0;
  let misses = 0;

  function clear() {
    generation++;
    if (active) native.close(index);
    previous = undefined;
    misses = 0;
    active = false;
  }

  async function draw(view, frame) {
    if (pending) return;
    pending = true;
    const run = generation;
    try {
      // Chromium may not have submitted a surface yet after show or resize.
      const image = await view.webContents.capturePage(undefined, { stayHidden: true }).catch(() => null);
      if (run !== generation || view.isDestroyed()) return;
      if (!image || image.isEmpty()) {
        if (++misses >= 12) throw new Error('killfeedDllError');
        return;
      }
      misses = 0;
      const scaleFactor = image.getScaleFactors()[0] || 1;
      const { width, height } = image.getSize(scaleFactor);
      const data = image.toBitmap({ scaleFactor });
      const { x, y } = frame.center ?
        { x: Math.round(frame.center.x - width / 2), y: Math.round(frame.center.y - height / 2) } :
        screen.dipToScreenPoint({ x: frame.x, y: frame.y });
      if (previous?.x === x && previous.y === y && previous.width === width &&
          Date.now() - lastPaint < 1000 && previous.data.equals(data)) return;
      const dll = load();
      active = true;
      if (!dll.paint(index, data, data.length, x, y, width, height)) throw new Error('killfeedDllError');
      previous = { data, x, y, width };
      lastPaint = Date.now();
    } finally { pending = false; }
  }

  return { clear, draw };
};
