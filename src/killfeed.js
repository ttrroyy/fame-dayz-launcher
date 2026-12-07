const { BrowserWindow, globalShortcut, screen, session, shell } = require('electron');
const { readFileSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { replaceCrosshairFile } = require('./crosshair-session');
const { origin, widgetUrl, sourceUrl, shortcut, normalize, bounds, overlayChanges } = require('./killfeed-layout');
const showKillfeedEmbeds = require('./killfeed-embeds');
const showKillfeedControls = require('./killfeed-controls');
const gameBar = require('./gamebar');
const createKillfeedGameBar = require('./killfeed-gamebar');

const widgetCss = 'html,body,#root { height:100%; width:100%; margin:0; background:transparent!important; overflow:hidden; }\n' +
  readFileSync(path.join(__dirname, 'killfeed-widget.css'), 'utf8');
const aliasesScript = readFileSync(path.join(__dirname, 'data', 'emoji-shortcodes.js'), 'utf8');
const icons = Object.fromEntries([...('👤💀🔫📏')].map(emoji => {
  const code = emoji.codePointAt(0).toString(16);
  const image = readFileSync(path.join(__dirname, '..', 'node_modules', '@twemoji', 'svg', code + '.svg'));
  return [emoji, 'data:image/svg+xml;base64,' + image.toString('base64')];
}));
const formattingScript = language => '(() => {\n' + aliasesScript + '\n(' + showKillfeedEmbeds.toString() +
  ')(document, emojiShortcodes, ' + JSON.stringify(icons) + ', ' + JSON.stringify(language) + '); })()';
const channelStatusScript = "(() => { if (window.rpc?.authenticated === false) return {}; " +
  "const name = document.querySelector('[class*=\"Chat_channelName__\"]')?.textContent?.replace(/^\\s*#/, '').trim(); " +
  "const avatar = [...document.querySelectorAll('img.fdzl-killfeed-avatar')].at(-1)?.src; " +
  "return name && name !== 'loading..' ? { name: name.slice(0, 100), avatar } : {}; })()";
const discordAvatar = /^https:\/\/cdn\.discordapp\.com\/avatars\/\d{17,20}\/(?:a_)?[0-9a-f]{32}\.webp\?size=32$/u;
const setupUrl = origin + '/overlay';
const controlLabels = {
  ru: { name: 'Настройки килфида', opacity: 'Фон', textScale: 'Текст', move: 'Переместить', resize: 'Размер окна', hide: 'Скрыть' },
  en: { name: 'Killfeed settings', opacity: 'Background', textScale: 'Text', move: 'Move', resize: 'Resize', hide: 'Hide' },
  uk: { name: 'Налаштування кілфіду', opacity: 'Тло', textScale: 'Текст', move: 'Перемістити', resize: 'Розмір вікна', hide: 'Сховати' },
};
const controls = (window, code) => window.webContents.executeJavaScriptInIsolatedWorld(909, [{ code }]);

function createKillfeed(file, foregroundGame, notify, parent, language = () => 'ru') {
  const gameBarFeed = createKillfeedGameBar();
  let settings = normalize();
  let work = Promise.resolve();
  let overlay;
  let setup;
  let timer;
  let retryAt = 0;
  let loadError = false;
  let channelName = '';
  let channelAvatar = '';
  let gameDisplay;
  let registered = '';
  let unavailable = '';
  let widgetSession;
  let stopped = false;

  const state = () => ({ settings, loadError, channelName, channelAvatar, gameDisplay, shortcutBusy: Boolean(unavailable) });
  const publish = () => notify(state());

  function closeOverlay() {
    const current = overlay;
    gameBarFeed.clear().catch(() => {});
    if (current?.interaction) stopReading(current, current.window.isFocused());
    overlay = undefined;
    channelName = '';
    channelAvatar = '';
    current?.window.destroy();
  }

  function stopReading(current, returnFocus) {
    const interaction = current.interaction;
    if (!interaction) return;
    current.interaction = undefined;
    const { window } = current;
    window.setIgnoreMouseEvents(true);
    controls(window, 'globalThis.fdzlKillfeedControls?.close()').catch(() => {});
    if (returnFocus && !interaction.game.focus?.()) window.blur();
    window.setFocusable(false);
  }

  function toggleReading() {
    if (settings.mode === 'gamebar') {
      if (foregroundGame()) openGameBar().catch(() => {});
      return;
    }
    const current = overlay;
    if (!current?.ready || !current.window.isVisible()) return;
    if (current.interaction) return stopReading(current, true);
    const game = foregroundGame();
    if (!game) return;
    const interaction = current.interaction = { game };
    current.window.setFocusable(true);
    current.window.setIgnoreMouseEvents(false);
    current.window.focus();
    const labels = controlLabels[language()] || controlLabels.ru;
    controls(current.window, '(' + showKillfeedControls.toString() + ')(document,' + JSON.stringify(labels) + ',' +
      JSON.stringify({ opacity: settings.opacity, textScale: settings.textScale }) + ')').catch(() => {
      if (current === overlay && current.interaction === interaction) stopReading(current, true);
    });
    setTimeout(() => {
      if (current === overlay && current.interaction === interaction && !current.window.isFocused()) stopReading(current, false);
    }, 350);
  }

  function syncControls(current, display) {
    const interaction = current.interaction;
    if (!interaction || interaction.polling) return;
    interaction.polling = true;
    controls(current.window, 'globalThis.fdzlKillfeedControls?.take()').then(actions => {
      if (current !== overlay || current.interaction !== interaction || !actions || !Object.keys(actions).length) return;
      return enqueue(async () => {
        if (current !== overlay) return;
        const change = overlayChanges(actions, settings, display);
        if (Object.keys(change).length) await save(change);
      });
    }).catch(() => {}).finally(() => { interaction.polling = false; });
  }

  function syncShortcut(active) {
    const binding = active ? settings.shortcut : '';
    if (binding === registered) return;
    if (registered) globalShortcut.unregister(registered);
    registered = '';
    if (!binding || unavailable === binding) return;
    if (globalShortcut.register(binding, toggleReading)) registered = binding;
    else {
      unavailable = binding;
      publish();
    }
  }

  function overlaySession() {
    if (widgetSession) return widgetSession;
    const isolated = session.fromPartition('persist:fdzl-killfeed');
    const allowedPermission = (contents, permission, caller) => {
      const isSetup = setup && contents === setup.webContents && (caller === origin || caller === setupUrl);
      const isOverlay = overlay && contents === overlay.window.webContents && (caller === origin || widgetUrl(caller));
      if (isSetup && permission === 'clipboard-sanitized-write') return true;
      return Boolean((isSetup || isOverlay) && ['loopback-network', 'local-network-access'].includes(permission));
    };
    isolated.setPermissionCheckHandler(allowedPermission);
    isolated.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(allowedPermission(contents, permission, details.requestingUrl));
    });
    isolated.webRequest.onBeforeRequest((request, done) => {
      const url = new URL(request.url);
      const discord = url.origin === origin || url.origin === 'https://cdn.discordapp.com' ||
        url.origin === 'https://media.discordapp.net' || url.origin === 'https://cdn.discordapp.net';
      const rpc = url.protocol === 'ws:' && url.hostname === '127.0.0.1' &&
        Number(url.port) >= 6463 && Number(url.port) <= 6472;
      const emojiImage = request.resourceType === 'image' && request.url.startsWith('data:image/svg+xml;base64,');
      done({ cancel: !discord && !rpc && !emojiImage });
    });
    isolated.on('will-download', event => event.preventDefault());
    return widgetSession = isolated;
  }

  function lockNavigation(contents) {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
  }

  async function openSetup() {
    if (settings.streamkitDisconnected) await enqueue(() => save({ streamkitDisconnected: false }));
    if (stopped) return;
    if (setup) {
      if (setup.isMinimized()) setup.restore();
      if (setup.isVisible()) setup.focus();
      return;
    }
    const current = setup = new BrowserWindow({
      parent, width: 1060, height: 760, show: false, title: 'Discord StreamKit',
      backgroundColor: '#131315', autoHideMenuBar: true,
      webPreferences: { session: overlaySession(), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    current.once('closed', () => { if (setup === current) setup = undefined; });
    lockNavigation(current.webContents);
    try {
      await current.loadURL(setupUrl);
      if (setup === current) current.show();
    } catch (error) {
      if (setup !== current) return;
      current.destroy();
      throw error;
    }
  }

  async function openGameBar() {
    const installed = await gameBar.installation(true);
    if (!installed?.gameBar) throw new Error('gameBarMissing');
    if (!gameBar.supportsKillfeed(installed)) throw new Error('killfeedGameBarMissing');
    await shell.openExternal('ms-gamebar://activate/' + installed.widget + '_App_Killfeed');
  }

  function style(current) {
    const css = widgetCss + '\n:root { --fdzl-opacity: ' + settings.opacity / 100 +
      '; --fdzl-text-scale: ' + settings.textScale / 100 + '; }';
    current.paint = current.paint.then(async () => {
      if (current !== overlay) return;
      const contents = current.window.webContents;
      const key = await contents.insertCSS(css, { cssOrigin: 'user' });
      if (current !== overlay) return;
      const old = current.css;
      current.css = key;
      if (old) await contents.removeInsertedCSS(old);
    });
    return current.paint;
  }

  function openOverlay(frame) {
    const widget = new BrowserWindow({
      ...frame, frame: false, transparent: true, focusable: false, show: false, skipTaskbar: true,
      resizable: false, movable: false, fullscreenable: false, hasShadow: false,
      webPreferences: { session: overlaySession(), sandbox: true, contextIsolation: true,
        nodeIntegration: false, backgroundThrottling: false, offscreen: settings.mode === 'gamebar' },
    });
    const current = overlay = { window: widget, paint: Promise.resolve(), frame };
    widget.setIgnoreMouseEvents(true);
    widget.setAlwaysOnTop(true, 'screen-saver');
    lockNavigation(widget.webContents);
    widget.on('blur', () => stopReading(current, false));
    widget.webContents.on('before-input-event', (event, input) => {
      if (current.interaction && input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        stopReading(current, true);
      }
    });
    const fail = () => {
      if (current !== overlay) return;
      loadError = true;
      retryAt = Date.now() + 10000;
      closeOverlay();
      publish();
    };
    widget.webContents.once('render-process-gone', fail);
    widget.loadURL(settings.url).then(async () => {
      if (current !== overlay) return;
      await Promise.all([
        style(current),
        widget.webContents.executeJavaScript(formattingScript(language())).catch(() => {}),
      ]);
    }).then(() => {
      if (current !== overlay) return;
      current.ready = true;
      loadError = false;
      publish();
      syncOverlay();
    }).catch(fail);
  }

  function syncOverlay() {
    const game = overlay?.interaction?.game || foregroundGame();
    syncShortcut(Boolean(game && overlay?.ready));
    const point = game ? screen.screenToDipPoint({ x: Math.round(game.x), y: Math.round(game.y) }) : { x: 0, y: 0 };
    const display = screen.getDisplayNearestPoint(point).bounds;
    if (game && (gameDisplay?.width !== display.width || gameDisplay?.height !== display.height)) {
      gameDisplay = { width: display.width, height: display.height };
      publish();
    }
    const frame = settings.mode === 'gamebar' ? { x: 0, y: 0, width: 440, height: 360 } : bounds(settings, display);
    if (!overlay) {
      if (Date.now() >= retryAt) openOverlay(frame);
      return;
    }
    const current = overlay;
    if (current.ready && Date.now() >= (current.nextStatus || 0)) {
      current.nextStatus = Date.now() + 1200;
      current.window.webContents.executeJavaScript(channelStatusScript).then(result => {
        if (overlay !== current) return;
        const name = typeof result?.name === 'string' ? result.name : '';
        const avatar = name && typeof result.avatar === 'string' && discordAvatar.test(result.avatar) ? result.avatar : '';
        if (name === channelName && avatar === channelAvatar) return;
        channelName = name;
        channelAvatar = avatar;
        publish();
      }).catch(() => {});
    }
    if (settings.mode === 'gamebar') {
      if (current.ready) gameBarFeed.tick(current.window, Boolean(game));
      return;
    }
    if (!game) {
      if (current.window.isVisible()) current.window.hide();
      return;
    }
    syncControls(current, display);
    if (Object.keys(frame).some(key => overlay.frame[key] !== frame[key])) {
      overlay.window.setBounds(frame);
      overlay.frame = frame;
    }
    if (overlay.ready && !overlay.window.isVisible()) overlay.window.showInactive();
  }

  function sync() {
    if (settings.enabled && settings.url && !settings.streamkitDisconnected && !stopped) {
      timer ??= setInterval(syncOverlay, 150);
      syncOverlay();
    } else {
      clearInterval(timer);
      timer = undefined;
      syncShortcut(false);
      closeOverlay();
    }
  }

  function enqueue(action) {
    const result = work.then(() => {
      if (!stopped) return action();
    });
    work = result.catch(() => {});
    return result;
  }

  async function save(change) {
    if (!change || typeof change !== 'object') return state();
    if (typeof change.url === 'string' && change.url && !sourceUrl(change.url)) throw new Error('killfeedInvalidLink');
    if (typeof change.shortcut === 'string' && change.shortcut && !shortcut(change.shortcut)) throw new Error('killfeedShortcutInvalid');
    const next = normalize(change, settings);
    const changedSource = settings.url !== next.url;
    const changedMode = settings.mode !== next.mode;
    const changedAppearance = settings.opacity !== next.opacity || settings.textScale !== next.textScale;
    try {
      await replaceCrosshairFile(file, JSON.stringify(next));
    } catch {
      throw new Error('killfeedStorageError');
    }
    if (stopped) return state();
    if (settings.shortcut !== next.shortcut || Object.hasOwn(change, 'shortcut')) unavailable = '';
    settings = next;
    if (settings.streamkitDisconnected) {
      setup?.destroy();
      loadError = false;
      retryAt = 0;
    }
    if (changedSource || changedMode) {
      closeOverlay();
      loadError = false;
      retryAt = 0;
    } else if (changedAppearance && overlay?.ready) {
      style(overlay).catch(() => {});
    }
    sync();
    publish();
    return state();
  }

  return {
    async start() {
      const saved = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
      if (stopped) return;
      settings = normalize(saved && typeof saved === 'object' ? saved : {});
      sync();
    },
    state,
    save: change => enqueue(() => save(change)),
    openSetup,
    openGameBar,
    stop() {
      stopped = true;
      setup?.destroy();
      sync();
    },
  };
}

module.exports = createKillfeed;
