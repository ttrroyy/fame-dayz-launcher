const { BrowserWindow, globalShortcut, screen, session, shell } = require('electron');
const { readFileSync, readdirSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { replaceCrosshairFile } = require('./crosshair-session');
const { origin, widgetUrl, sourceUrl, shortcut, normalize, bounds, dragChanges, overlayChanges, gameBarWidth,
  alignLatestMessages } = require('./killfeed-layout');
const showKillfeedEmbeds = require('./killfeed-embeds');
const showKillfeedControls = require('./killfeed-controls');
const gameBar = require('./gamebar');
const createKillfeedGameBar = require('./killfeed-gamebar');

const widgetCss = 'html,body,#root { height:100%; width:100%; margin:0; background:transparent!important; overflow:hidden; }\n' +
  readFileSync(path.join(__dirname, 'killfeed-widget.css'), 'utf8');
const aliasesScript = readFileSync(path.join(__dirname, 'data', 'emoji-shortcodes.js'), 'utf8');
const emojiDir = path.join(__dirname, '..', 'node_modules', '@twemoji', 'svg');
const emojiFiles = new Map(readdirSync(emojiDir).filter(file => /^[a-f0-9-]+\.svg$/u.test(file)).map(file => {
  const symbol = String.fromCodePoint(...file.slice(0, -4).split('-').map(hex => parseInt(hex, 16)));
  return [symbol, file];
}));
const svgUrl = image => 'data:image/svg+xml;base64,' + image.toString('base64');
// StreamKit accepts inline images. Send common icons immediately, then only the ones used by this feed.
const icons = Object.fromEntries([...emojiFiles].map(([key, file]) =>
  [key, '👤💀🔫📏⚔🔥'.includes(key) ? svgUrl(readFileSync(path.join(emojiDir, file))) : null]));
async function supplyEmoji(contents, keys) {
  if (!Array.isArray(keys) || !keys.length) return;
  const entries = await Promise.all(keys.slice(0, 64).filter(key => emojiFiles.has(key)).map(async key =>
    [key, svgUrl(await readFile(path.join(emojiDir, emojiFiles.get(key))))]));
  if (!contents.isDestroyed()) await contents.executeJavaScript('window.fdzlIcons?.applyBatch(' + JSON.stringify(entries) + ')');
}
const formattingScript = language => '(() => {\n' + aliasesScript + '\n(' + showKillfeedEmbeds.toString() +
  ')(document, emojiShortcodes, ' + JSON.stringify(icons) + ', ' + JSON.stringify(language) + ', ' +
  alignLatestMessages.toString() + '); })()';
const channelStatusScript = "(() => { if (window.rpc?.authenticated === false) return { icons: window.fdzlIcons?.needed() }; " +
  "const name = document.querySelector('[class*=\"Chat_channelName__\"]')?.textContent?.replace(/^\\s*#/, '').trim(); " +
  "const avatar = [...document.querySelectorAll('img.fdzl-killfeed-avatar')].at(-1)?.src; " +
  "return { name: name && name !== 'loading..' ? name.slice(0, 100) : '', avatar, icons: window.fdzlIcons?.needed() }; })()";
const discordAvatar = /^https:\/\/cdn\.discordapp\.com\/avatars\/\d{17,20}\/(?:a_)?[0-9a-f]{32}\.webp\?size=32$/u;
const setupUrl = origin + '/overlay';
const controlLabels = {
  ru: { name: 'Настройки килфида', opacity: 'Фон', textScale: 'Текст', move: 'Переместить', resize: 'Размер окна', hide: 'Скрыть' },
  en: { name: 'Killfeed settings', opacity: 'Background', textScale: 'Text', move: 'Move', resize: 'Resize', hide: 'Hide' },
  uk: { name: 'Налаштування кілфіду', opacity: 'Тло', textScale: 'Текст', move: 'Перемістити', resize: 'Розмір вікна', hide: 'Сховати' },
};
const controls = (window, code) => window.webContents.executeJavaScriptInIsolatedWorld(909, [{ code }]);
const outlinePage = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<meta charset="utf-8"><style>body{margin:0;height:100dvh;box-sizing:border-box;border:2px solid #9dc8f6;' +
  'background:#9dc8f618;box-shadow:inset 0 0 0 1px #171719}</style>');

function createKillfeed(file, foregroundGame, notify, parent, language = () => 'ru', desktop = {}) {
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
  let gameDisplayId;
  let lastGame;
  let registered = '';
  let unavailable = '';
  let widgetSession;
  let stopped = false;

  const state = () => ({ settings, loadError, channelName, channelAvatar, gameDisplay, shortcutBusy: Boolean(unavailable) });
  const publish = () => notify(state());

  function closeOverlay() {
    const current = overlay;
    gameBarFeed.clear().catch(() => {});
    if (current?.interaction) stopReading(current, !current.window.isDestroyed() && current.window.isFocused());
    overlay = undefined;
    channelName = '';
    channelAvatar = '';
    if (current && !current.window.isDestroyed()) current.window.destroy();
  }

  function stopReading(current, returnFocus) {
    const interaction = current.interaction;
    if (!interaction) return;
    current.interaction = undefined;
    clearInterval(interaction.timer);
    interaction.outline?.destroy();
    const { window } = current;
    if (window.isDestroyed()) return;
    window.setIgnoreMouseEvents(true);
    controls(window, 'globalThis.fdzlKillfeedControls?.close()').catch(() => {});
    if (returnFocus && !interaction.game.focus?.()) window.blur();
    window.setFocusable(false);
  }

  function displayFor(game) {
    // Retain the last client area when Alt+Tab gives the editor focus.
    if (game) lastGame = game;
    else if (!lastGame?.stillOpen?.()) lastGame = null;
    if (lastGame) {
      const point = screen.screenToDipPoint({ x: Math.round(lastGame.x), y: Math.round(lastGame.y) });
      const display = screen.getDisplayNearestPoint(point);
      gameDisplayId = display.id;
      const rect = lastGame.client ? screen.screenToDipRect(null, lastGame.client) : display.bounds;
      return { ...rect, live: true, scaleFactor: display.scaleFactor };
    }
    const previous = screen.getAllDisplays().find(display => display.id === gameDisplayId);
    const launcher = parent && !parent.isDestroyed() ? parent.getBounds() : null;
    const display = previous || screen.getDisplayNearestPoint(launcher
      ? { x: Math.round(launcher.x + launcher.width / 2), y: Math.round(launcher.y + launcher.height / 2) }
      : { x: 0, y: 0 });
    return { ...display.bounds, live: false, scaleFactor: display.scaleFactor };
  }

  function updateDisplay(display = displayFor(foregroundGame())) {
    const { width, height, live, scaleFactor } = display;
    if (gameDisplay?.width === width && gameDisplay.height === height &&
        gameDisplay.live === live && gameDisplay.scaleFactor === scaleFactor) return;
    gameDisplay = { width, height, live, scaleFactor };
    publish();
  }

  function drawOutline(interaction, frame) {
    if (!interaction.outline) {
      interaction.outline = new BrowserWindow({
        ...frame, frame: false, transparent: true, focusable: false, show: false, skipTaskbar: true,
        resizable: false, hasShadow: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      const { outline } = interaction;
      outline.setIgnoreMouseEvents(true);
      outline.setAlwaysOnTop(true, 'screen-saver');
      outline.loadURL(outlinePage).then(() => {
        if (outline.isDestroyed()) return;
        interaction.outlineReady = true;
        if (interaction.drag) outline.showInactive();
      }).catch(() => {});
    }
    interaction.outline.setBounds(frame);
    if (interaction.outlineReady && !interaction.outline.isVisible()) interaction.outline.showInactive();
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
    const interaction = current.interaction = { game, display: displayFor(game) };
    current.window.setFocusable(true);
    current.window.setIgnoreMouseEvents(false);
    current.window.focus();
    const labels = controlLabels[language()] || controlLabels.ru;
    controls(current.window, '(' + showKillfeedControls.toString() + ')(document,' + JSON.stringify(labels) + ',' +
      JSON.stringify({ opacity: settings.opacity, textScale: settings.textScale }) + ')').catch(() => {
      if (current === overlay && current.interaction === interaction) stopReading(current, true);
    });
    interaction.timer = setInterval(() => syncControls(current, interaction), 32);
    setTimeout(() => {
      if (current === overlay && current.interaction === interaction && !current.window.isFocused()) stopReading(current, false);
    }, 350);
  }

  function syncControls(current, interaction) {
    if (interaction.polling) return;
    interaction.polling = true;
    controls(current.window, 'globalThis.fdzlKillfeedControls?.take()').then(async actions => {
      if (current !== overlay || current.interaction !== interaction || !actions) return;
      const { display } = interaction;
      const event = actions.finished || actions.drag;
      if (event) {
        if (event.id !== interaction.drag?.id) interaction.drag = { id: event.id, layout: settings };
        const layout = interaction.drag.layout;
        const change = dragChanges(event.edge, event.x * 100 / display.width, event.y * 100 / display.height, layout);
        if (actions.finished) {
          interaction.drag = undefined;
          try {
            if (event.x || event.y) await enqueue(() => save(change));
          } finally {
            if (interaction.outline && !interaction.outline.isDestroyed()) interaction.outline.hide();
          }
        } else if (event.x || event.y || interaction.outline?.isVisible()) {
          drawOutline(interaction, bounds(normalize(change, layout), display));
        }
      } else if (interaction.drag) {
        interaction.drag = undefined;
        interaction.outline?.hide();
      }
      const change = overlayChanges(actions, settings, display);
      if (Object.keys(change).length) await enqueue(() => save(change));
    }).catch(() => {}).finally(() => { interaction.polling = false; });
  }

  function syncShortcut(active) {
    const binding = active ? settings.shortcut : '';
    if (binding === registered) return;
    if (registered) globalShortcut.unregister(registered);
    registered = '';
    if (!binding || unavailable === binding) return;
    try {
      if (globalShortcut.register(binding, toggleReading)) {
        registered = binding;
        return;
      }
    } catch { /* The platform may reject a reserved accelerator. */ }
    unavailable = binding;
    publish();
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

  let connecting;
  let guilds = [];
  const channels = new Map();
  const directoryScript = require('./killfeed-directory').toString();
  function openSetup() {
    if (connecting) return connecting;
    if (setup && guilds.length) return Promise.resolve(guilds);
    connecting = connectDirectory().finally(() => { connecting = undefined; });
    return connecting;
  }

  async function connectDirectory() {
    if (settings.streamkitDisconnected) await enqueue(() => save({ streamkitDisconnected: false }));
    if (stopped) return [];
    // A page without servers is opened again on every click: do not leave the previous one hidden.
    const previous = setup;
    setup = undefined;
    previous?.destroy();
    channels.clear();
    const current = setup = new BrowserWindow({
      show: false, skipTaskbar: true,
      webPreferences: { session: overlaySession(), sandbox: true, contextIsolation: true,
        backgroundThrottling: false, nodeIntegration: false },
    });
    current.once('closed', () => {
      if (setup !== current) return;
      setup = undefined;
      guilds = [];
      channels.clear();
    });
    lockNavigation(current.webContents);
    try {
      await current.loadURL(setupUrl);
      const result = await current.webContents.executeJavaScript('(' + directoryScript + ')()');
      if (current !== setup || stopped) return [];
      guilds = result;
      if (!settings.streamkitLinked) await enqueue(() => save({ streamkitLinked: true }));
      return guilds;
    } catch (error) {
      if (setup === current) current.destroy();
      throw error;
    }
  }

  async function listChannels(id) {
    if (!setup || !/^\d{17,20}$/u.test(id) || !guilds.some(item => item.id === id)) return [];
    if (!channels.has(id)) {
      const current = setup;
      const task = current.webContents.executeJavaScript('(' + directoryScript + ')(' + JSON.stringify(id) + ')')
        .catch(error => {
          if (current === setup) channels.delete(id);
          throw error;
        });
      channels.set(id, task);
    }
    return channels.get(id);
  }

  async function openGameBar() {
    const installed = await gameBar.installation(true);
    if (!installed?.gameBar) throw new Error('gameBarMissing');
    if (!gameBar.supportsKillfeed(installed)) throw new Error('killfeedGameBarMissing');
    await shell.openExternal('ms-gamebar://activate/' + installed.widget + '_App_Killfeed');
  }

  function style(current) {
    const stretch = settings.mode !== 'gamebar' ? settings.width / settings.baseWidth : 1;
    const css = widgetCss + '\n:root { --fdzl-opacity: ' + settings.opacity / 100 +
      '; --fdzl-text-scale: ' + settings.textScale / 100 + '; --fdzl-width-stretch: ' + stretch + '; }';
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
    widget.webContents.setZoomFactor(1);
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
    current.fail = fail;
    widget.once('closed', fail);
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
    const display = displayFor(game);
    updateDisplay(display);
    const frame = settings.mode === 'gamebar' ? { x: 0, y: 0, width: gameBarWidth, height: 360 } : bounds(settings, display);
    if (!overlay) {
      if (Date.now() >= retryAt) openOverlay(frame);
      return;
    }
    const current = overlay;
    if (current.ready && Date.now() >= (current.nextStatus || 0)) {
      current.nextStatus = Date.now() + 1200;
      current.window.webContents.executeJavaScript(channelStatusScript).then(result => {
        if (overlay !== current) return;
        supplyEmoji(current.window.webContents, result?.icons).catch(() => {});
        const name = typeof result?.name === 'string' ? result.name : '';
        if (name && !settings.streamkitLinked && !current.remembering) {
          current.remembering = true;
          enqueue(() => settings.streamkitDisconnected ? null : save({ streamkitLinked: true })).catch(() => {});
        }
        if (name) current.disconnectedAt = 0;
        else if (channelName) current.disconnectedAt = Date.now();
        if (current.disconnectedAt && Date.now() - current.disconnectedAt > 15000) return current.fail();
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
    // Windows may reposition a hidden overlay when DayZ changes resolution or DPI.
    if (!current.window.isVisible() || Date.now() >= (current.nextBoundsCheck || 0)) {
      current.frame = current.window.getBounds();
      current.nextBoundsCheck = Date.now() + 1000;
    }
    if (Object.keys(frame).some(key => current.frame[key] !== frame[key])) {
      current.window.setBounds(frame);
      current.frame = frame;
    }
    if (!current.ready) return;
    if (!current.window.isVisible()) {
      current.window.showInactive();
      current.nextRaise = 0;
    }
    if (!current.interaction && Date.now() >= (current.nextRaise || 0)) {
      current.nextRaise = Date.now() + 1000;
      if (desktop.raiseOverlay) desktop.raiseOverlay(current.window.getNativeWindowHandle());
      else current.window.setAlwaysOnTop(true, 'screen-saver');
    }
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
    const changedStretch = next.mode !== 'gamebar' && settings.width / settings.baseWidth !== next.width / next.baseWidth;
    const changedAppearance = changedStretch || settings.opacity !== next.opacity || settings.textScale !== next.textScale;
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
      if (saved && typeof saved === 'object') {
        settings = normalize({ ...saved, baseWidth: saved.baseWidth ?? saved.width });
      }
      screen.on('display-metrics-changed', onDisplayChanged);
      screen.on('display-removed', onDisplayChanged);
      parent?.on('move', onDisplayChanged);
      updateDisplay();
      sync();
    },
    state,
    save: change => enqueue(() => save(change)),
    openSetup,
    listChannels,
    openGameBar,
    stop() {
      stopped = true;
      screen.removeListener('display-metrics-changed', onDisplayChanged);
      screen.removeListener('display-removed', onDisplayChanged);
      parent?.removeListener('move', onDisplayChanged);
      setup?.destroy();
      sync();
    },
  };

  function onDisplayChanged() {
    updateDisplay();
  }
}

module.exports = createKillfeed;
