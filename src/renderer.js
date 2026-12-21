const $ = id => document.getElementById(id);
const api = window.fdzl;
const langs = ['ru', 'en', 'uk'];
const languageNames = { ru: 'Русский', en: 'English', uk: 'Українська' };
const locale = { ru: 'ru-RU', en: 'en-GB', uk: 'uk-UA' };
const rowHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-height'));
const mapNames = { chernarusplus: 'Chernarus', enoch: 'Livonia', sakhal: 'Sakhal', nasdara: 'Nasdara' };
const modSummaries = new Map();
const checkedSummaries = new Set();
const visibleRefreshMs = 120_000;
const checkedPings = new Map();
const pingResults = new Map();
const pingInFlight = new Set();
let automaticPingAllowed;
let pingGeneration = 0;
let pingTimer;
let freshViewport = true;
let pingPaintPending = false;
let summaryTimer;
let summaryBusy = false;
let language = localStorage.getItem('fdzl-language') || 'ru';
if (!langs.includes(language)) language = 'ru';
let numberFormat;
let dateFormat;
let collator;
let regionNames;
let countryFilter;
let rows = [];
let visibleRows = [];
let pendingPingRows = [];
let library = [];
let visibleMods = [];
let sort = 'name';
let descending = false;
let tab = 'servers';
let tabReadyAt = 0;
let tabWorkTimer;
let tabAnimation;
let selected;
let selectedMods;
let modError;
let joinState;
let revision = 0;
let directory;
let options = {};
let admin = false;
let settingsBaseline;
let reshadeState = 'none';
let currentReshadeHotkey;
let editedReshadeHotkey;
let profileBaseline = {};
let profileRequest = 0;
let savingSettings = false;
let savingCrosshairVisibility = false;
let crosshairDesign = FDZLCrosshair.normalize();
let displayModes = [];
let launcherVersion = '';
let updateResult;
let nextUpdateCheck = 0;
const cachedHistory = storage('fdzl-release-history', []);
let releaseHistory = Array.isArray(cachedHistory) ? cachedHistory.filter(entry =>
  typeof entry?.version === 'string' && typeof entry.notes === 'string') : [];
let checkingUpdates = false;
let installingUpdate = false;
let refreshing = false;
let catalogPartial = false;
let steamReadyDuringRefresh = false;
let catalogCycle = 0;
let catalogError;
let catalogLoaded = false;
let libraryBusy = false;
let libraryError;
let changingSubscriptions = false;
let pendingMods = false;
let checkingMods = false;
let joining = false;
let stoppingGame = false;
let activeLaunch;
let queuedJoin;
let requestingMods = false;
let scrolling = false;
let scrollIdle;
let queuedRows;
let catalogPaintPending = false;
const pickedMods = new Set(storage('fdzl-launch-mods', []));
const favorites = new Set(storage('fdzl-favorites', []));
const played = storage('fdzl-played', {});
const filterIds = ['country', 'map', 'version', 'ping', 'camera', 'mod-filter'];
const checkIds = ['favorites', 'played', 'live', 'unlocked', 'not-full'];
const serverFilters = storage('fdzl-server-filters', {}) || {};
const dynamicFilters = new Set(['country', 'map', 'version']);
const serverTab = () => tab === 'servers' || tab === 'official';

function saveFilters() {
  if (!serverTab()) return;
  const values = serverFilters[tab] ||= {};
  for (const id of filterIds) if (!dynamicFilters.has(id)) values[id] = $(id).value;
  for (const id of checkIds) values[id] = $(id).checked;
  values.search = $('search').value;
  values.sort = sort;
  values.descending = descending;
  localStorage.setItem('fdzl-server-filters', JSON.stringify(serverFilters));
}

function restoreFilters() {
  const values = serverFilters[tab] ||= {};
  countryFilter = values.country || '';
  for (const id of filterIds) if (!dynamicFilters.has(id)) $(id).value = values[id] || '';
  for (const id of checkIds) $(id).checked = values[id] === true;
  $('search').value = values.search || '';
  const filtered = Boolean(values.search?.trim()) || [...filterIds, ...checkIds].some(id => values[id]);
  const savedSort = filtered && document.querySelector('[data-sort="' + CSS.escape(values.sort || '') + '"]');
  sort = savedSort ? values.sort : 'name';
  descending = savedSort ? values.descending ?? false : false;
  for (const column of document.querySelectorAll('th[aria-sort]')) column.removeAttribute('aria-sort');
  document.querySelector('[data-sort="' + sort + '"]').parentElement.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
  if (collator) updateOptions();
}

function storage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function tr(key, ...values) {
  const text = strings[key]?.[langs.indexOf(language)] || key;
  return text.replace(/\{(\d+)\}/gu, (_, index) => values[index] ?? '');
}

function readable(error) {
  const message = error?.message || '';
  if (message === 'nvidiaFailed') return tr(message);
  if (message === strings.crosshairModeLocked[0]) return tr('crosshairModeLocked');
  if (message === 'DayZ уже запущена.') return tr('dayzRunning');
  if (message === 'DayZ уже запускается.') return tr('dayzLaunching');
  if (message === 'DayZ завершает работу.') return tr('dayzClosing');
  if (message === 'Запуск отменён.') return tr('cancelledLaunch');
  if (message === strings.dayzStopDenied[0]) return tr('dayzStopDenied');
  if (message === 'DayZ не запустилась. Проверьте BattlEye и файлы игры.') return tr('dayzLaunchFailed');
  if (message === 'DayZ не запустилась.') return tr('dayzTimeout');
  if (language === 'ru') return error?.message || tr('operationFailed');
  const text = error?.message || '';
  if (text.includes('Перезапустите FDZL')) return tr('restartFolder');
  if (text.includes('Выберите папку')) return tr('badFolder');
  if (text.includes('Введите пароль')) return tr('enterPassword');
  if (text.includes('Сервер не ответил')) return tr('noReply');
  if (text.includes('Steamworks') || text.includes('Укажите папку DayZ')) return tr('noSteam');
  return tr('operationFailed');
}

const label = (id, text) => { $(id).textContent = text; };
const show = (id, visible) => { $(id).hidden = !visible; };
const fmt = value => numberFormat.format(value);
const population = row => row.players + ' / ' + row.slots + (row.queue > 0 ? ' (+' + fmt(row.queue) + ')' : '');
const measuredPing = row => !row.offline && (row.pingSource === 'udp' || row.pingSource === 'steam') &&
  Number.isFinite(row.ping) && row.ping >= 0 && Number.isFinite(row.pingCheckedAt);
const pingKey = row => row.id + '/' + row.queryPort;
function serverTitle(row) {
  const name = (row.name || '').replace(/\p{Cc}/gu, '').trim();
  return name.replace(/[\p{Cf}\s]/gu, '') ? name : row.id;
}
const withMeasuredPing = row => {
  const measured = pingResults.get(pingKey(row));
  return measured && measured.pingCheckedAt > (row.pingCheckedAt || 0) ?
    { ...row, ...measured } : row;
};
const ping = row => measuredPing(row) ? row.ping + ' ' + tr('ms') : '—';
const mapName = value => mapNames[value.toLowerCase()] || value;
const modCount = row => modSummaries.get(row.id)?.count ?? row.modCount ?? (row.modded ? null : 0);

function setLanguage(next) {
  language = next;
  api.window('language', langs.indexOf(next));
  localStorage.setItem('fdzl-language', next);
  document.documentElement.lang = next;
  numberFormat = new Intl.NumberFormat(locale[next]);
  dateFormat = new Intl.DateTimeFormat(locale[next], { month: 'short', day: 'numeric' });
  collator = new Intl.Collator(locale[next], { numeric: true, sensitivity: 'base' });
  regionNames = new Intl.DisplayNames([locale[next]], { type: 'region' });
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.dataset.text);
  for (const element of document.querySelectorAll('[data-title]')) {
    element.title = tr(element.dataset.title);
    element.setAttribute('aria-label', element.title);
  }
  for (const element of document.querySelectorAll('[data-placeholder]')) element.placeholder = tr(element.dataset.placeholder);
  const current = $('language-current');
  current.firstElementChild.className = 'flag flag-' + next;
  label('language-name', languageNames[next]);
  for (const button of document.querySelectorAll('[data-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === next));
  }
  $('language').open = false;
  if (next) {
    updateOptions();
    updateServerList();
    updateLibrary();
    showPickedCount();
    renderUpdates();
    paintCrosshair();
    if (selected) renderDetails();
  }
}

function updateOptions() {
  for (const id of ['country', 'map', 'version']) {
    const control = $(id);
    const selectedValue = id === 'country' ? countryFilter : serverFilters[tab]?.[id] || '';
    const values = [...new Set(rows.map(row => row[id]).filter(Boolean))];
    if (id === 'country' && selectedValue && !values.includes(selectedValue)) values.push(selectedValue);
    const display = value => id === 'country' ? regionNames.of(value) : id === 'map' ? mapName(value) : value;
    const choices = values.map(value => ({ value, name: display(value) }));
    choices.sort((a, b) => id === 'version' ? collator.compare(b.name, a.name) : collator.compare(a.name, b.name));
    const placeholder = tr(id === 'country' ? 'allCountries' : 'any');
    if (control.options.length !== values.length + 1 ||
        choices.some(({ value, name }, index) => control.options[index + 1].value !== value ||
          control.options[index + 1].label !== name)) {
      control.replaceChildren(new Option(placeholder, ''), ...choices.map(({ name, value }) => new Option(name, value)));
    } else if (control.options[0].textContent !== placeholder) {
      control.options[0].textContent = placeholder;
    }
    const value = values.includes(selectedValue) ? selectedValue : '';
    if (control.value !== value) control.value = value;
  }
}

function scheduleCatalogPaint() {
  if (catalogPaintPending || !queuedRows || scrolling) return;
  catalogPaintPending = true;
  requestIdleCallback(() => {
    catalogPaintPending = false;
    if (!queuedRows || scrolling) return;
    if (document.querySelector('.filters select:open')) {
      catalogPaintPending = true;
      setTimeout(() => {
        catalogPaintPending = false;
        scheduleCatalogPaint();
      }, 150);
      return;
    }
    const next = queuedRows;
    queuedRows = null;
    setRows(next);
  }, { timeout: 350 });
}

function queueCatalogRows(next) {
  queuedRows = next;
  scheduleCatalogPaint();
}

function setRows(next, defer = false) {
  if (defer && (scrolling || document.querySelector('.filters select:open'))) return queueCatalogRows(next);
  const scroller = $('server-scroll');
  const offset = scroller.scrollTop;
  const anchor = offset > rowHeight * 2 ? visibleRows[Math.floor(offset / rowHeight)]?.id : null;
  rows = next = next.map(row => {
    const latest = withMeasuredPing(row);
    const name = serverTitle(latest);
    return name === latest.name ? latest : { ...latest, name };
  });
  if (!serverTab()) renderServerStatus();
  else {
    updateOptions();
    updateServerList(anchor, offset % rowHeight);
  }
  if (selected) {
    const fresh = next.find(row => row.id === selected.id);
    if (fresh) {
      selected = fresh;
      updateDetailsHeader();
    }
  }
}

function updateServerList(anchor, remainder = 0) {
  if (!serverTab()) return renderServerStatus();
  const query = $('search').value.toLowerCase().trim();
  const map = $('map').value;
  const version = $('version').value;
  const maxPing = Number($('ping').value);
  const camera = $('camera').value;
  const mods = $('mod-filter').value;
  const [saved, recent, populated, unlocked, notFull] = checkIds.map(id => $(id).checked);
  pendingPingRows = [];
  visibleRows = rows.filter(row => {
    if (tab !== 'mods' && Boolean(row.official) !== (tab === 'official')) return false;
    if (countryFilter && row.country !== countryFilter && !(row.offline && (saved || recent || query))) return false;
    if (saved && !favorites.has(row.id) || recent && !played[row.id]) return false;
    if (map && row.map !== map || version && row.version !== version) return false;
    if (populated && !row.players && !(query && row.offline) || unlocked && row.password || notFull && row.players >= row.slots) return false;
    if (mods && (mods === 'modded') !== row.modded || camera && (camera === '1') !== row.firstPerson) return false;
    if (query && ![row.name, row.map, mapName(row.map), row.id].some(value => value.toLowerCase().includes(query))) return false;
    if (maxPing && !(query && row.offline) && (!measuredPing(row) || row.ping > maxPing)) {
      if (!row.offline) pendingPingRows.push(row);
      return false;
    }
    return true;
  });
  const score = (row, key) => {
    if (key === 'favorite') return row.players;
    if (key === 'played') return played[row.id] || 0;
    return row[key];
  };
  visibleRows.sort((a, b) => {
    const pinned = Number(favorites.has(b.id)) - Number(favorites.has(a.id));
    if (pinned) return pinned;
    let order;
    if (sort === 'ping') {
      if (measuredPing(a) !== measuredPing(b)) return measuredPing(a) ? -1 : 1;
      if (!measuredPing(a)) return collator.compare(a.name, b.name);
    }
    if (sort === 'modCount') {
      const first = modCount(a);
      const second = modCount(b);
      if ((first === null) !== (second === null)) return first === null ? 1 : -1;
      order = (first ?? 0) - (second ?? 0);
    } else {
      order = sort === 'name' || sort === 'map' ? collator.compare(a[sort], b[sort]) : score(a, sort) - score(b, sort);
    }
    return (descending ? -order : order) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
  });
  if (anchor) {
    const index = visibleRows.findIndex(row => row.id === anchor);
    if (index >= 0) $('server-scroll').scrollTop = index * rowHeight + remainder;
  }
  renderServerStatus();
  paint('servers', true);
}

function renderServerStatus() {
  const official = rows.reduce((count, row) => count + Number(row.official), 0);
  const players = rows.reduce((count, row) => count + row.players, 0);
  label('status', tr('playerCountTitle', fmt(players), launcherVersion));
  label('range', tr('serverCount', fmt(visibleRows.length)));
  label('server-counts', [
    refreshing ? tr('updating') : catalogError ? tr('offlineCatalog') : '',
    tr('counts', fmt(official), fmt(rows.length - official)),
  ].filter(Boolean).join(' · '));
  show('empty', !visibleRows.length);
  const emptyTitle = refreshing ? 'updating' : catalogError ? 'offlineCatalog' : rows.length ? 'noMatches' : 'servers';
  label('empty-title', tr(emptyTitle));
  label('empty-copy', catalogError ? readable(catalogError) :
    refreshing ? tr('waitSteam') : rows.length ? tr('adjustFilters') : catalogLoaded ? tr('noRows') : tr('checking'));
  show('empty-settings', Boolean(catalogError && !directory));
}

function button(text, description, action, className = 'symbol') {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = text;
  element.title = description;
  element.setAttribute('aria-label', description);
  element.onclick = action;
  return element;
}

function iconButton(icon, description, action, className) {
  const control = button('', description, action, className);
  const glyph = document.createElement('span');
  glyph.className = 'icon';
  glyph.dataset.icon = icon;
  glyph.setAttribute('aria-hidden', 'true');
  control.append(glyph);
  return control;
}

function serverFlag(code) {
  if (!/^[A-Z]{2}$/u.test(code || '')) return null;
  const image = document.createElement('img');
  image.className = 'server-flag';
  image.src = '../node_modules/flag-icons/flags/4x3/' + code.toLowerCase() + '.svg';
  image.alt = regionNames.of(code);
  image.title = image.alt;
  image.addEventListener('error', () => image.remove(), { once: true });
  return image;
}

function addFlagAndText(element, code, text) {
  const flag = serverFlag(code);
  element.replaceChildren(...(flag ? [flag, document.createTextNode(' ' + text)] : [text]));
}

function cell(row, text, className) {
  const target = row.insertCell();
  target.textContent = text;
  if (className) target.className = className;
  return target;
}

function serverRow(server) {
  const row = document.createElement('tr');
  row.dataset.id = server.id;
  row.classList.add('click-row');
  row.onclick = event => { if (!event.target.closest('button, input, a')) openServer(server); };
  const saved = favorites.has(server.id);
  const star = iconButton(saved ? 'favorited' : 'favorite', tr(saved ? 'favorited' : 'favorite'), () => toggleFavorite(server.id));
  star.dataset.key = 'favorite';
  star.setAttribute('aria-pressed', String(favorites.has(server.id)));
  row.insertCell().append(star);
  const name = button('', server.name + ' · ' + server.id, () => openServer(server), 'row-name');
  name.dataset.key = 'name';
  const title = document.createElement('strong');
  title.classList.toggle('server-dim', Boolean(server.offline || server.password));
  if (server.offline) {
    const offline = document.createElement('span');
    offline.className = 'server-badge network-offline';
    offline.title = tr('cachedServer');
    title.append(offline);
  }
  if (server.password) {
    const lock = document.createElement('span');
    lock.className = 'server-badge lock';
    lock.title = tr('serverPassword');
    title.append(lock);
  }
  title.append(server.name);
  const sub = document.createElement('small');
  const names = (modSummaries.get(server.id)?.names || server.modNames || []).filter(Boolean);
  addFlagAndText(sub, server.country,
    [server.id, server.offline ? tr('cachedServer') : '', names.join(', ')].filter(Boolean).join(' · '));
  name.title = server.name + ' · ' + sub.textContent;
  name.append(title, sub);
  row.insertCell().append(name);
  cell(row, played[server.id] ? dateFormat.format(played[server.id]) : '—', 'muted');
  const map = document.createElement('span');
  map.className = 'server-map';
  const nameOnMap = mapName(server.map);
  const mapLabel = document.createElement('span');
  mapLabel.className = 'cell-ellipsis';
  mapLabel.textContent = nameOnMap || (server.time ? '' : '—');
  map.append(mapLabel);
  if (server.time) {
    const time = document.createElement('span');
    time.className = 'server-map-time';
    time.textContent = (nameOnMap ? '· ' : '') + server.time;
    map.append(time);
  }
  map.title = [nameOnMap, server.time].filter(Boolean).join(' · ');
  row.insertCell().append(map);
  cell(row, population(server), 'numeric');
  const count = modCount(server);
  cell(row, count === null ? '—' : fmt(count), 'numeric muted').title =
    count === null ? tr('modCountUnknown') : tr('modCount', fmt(count));
  const pingCell = cell(row, ping(server), 'numeric');
  pingCell.title = tr(!measuredPing(server) ? 'pendingPing' : server.pingSource === 'steam' ? 'steamPing' : 'directPing');
  const actions = row.insertCell();
  actions.className = 'row-actions';
  const reload = iconButton('refresh', tr('refresh'), () => refreshOne(server, reload));
  reload.dataset.key = 'refresh';
  const join = iconButton('play', tr('join'), () => openServer(server), 'symbol play');
  join.dataset.key = 'join';
  const copy = iconButton('copy', tr('copyAddress'), () => copyAddress(server.id, 'server-copy-status'));
  copy.dataset.key = 'copy';
  actions.append(copy, reload, join);
  return row;
}

function modBusy(mod) {
  return libraryState.get(mod.id) === 'download' || mod.updating;
}

function modState(mod) {
  return tr(modBusy(mod) ? 'loading' :
    mod.installed ? 'installed' : mod.subscribed ? 'subscribed' : 'missing');
}

function fileSize(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  const unit = bytes >= 1073741824 ? [1073741824, 'gigabyte'] :
    bytes >= 1048576 ? [1048576, 'megabyte'] : bytes >= 1024 ? [1024, 'kilobyte'] : [1, 'byte'];
  return new Intl.NumberFormat(locale[language], { style: 'unit', unit: unit[1], maximumFractionDigits: 1 })
    .format(bytes / unit[0]);
}

const libraryState = new Map();
const workshopProgress = new Map();
let workshopPaused = false;

// Sweep the loading bar 0→100 while a mod is checked but has no real byte progress yet
// (e.g. an "update" that turns out to have nothing to download), so there is still feedback.
const modSweeps = new Map();
const sweepDuration = 800;

function stopSweep(id) {
  const handle = modSweeps.get(id);
  if (handle) {
    clearTimeout(handle.timer);
    cancelAnimationFrame(handle.raf);
  }
  modSweeps.delete(id);
}

function sweepFrame(id, start) {
  const handle = modSweeps.get(id);
  if (!handle) return;
  const mod = library.find(item => item.id === id);
  const row = $('library').querySelector('tr[data-id="' + CSS.escape(id) + '"]');
  const progress = workshopProgress.get(id) || mod?.progress;
  if (!mod || !row || progress?.total > 0 || !modBusy(mod)) {
    modSweeps.delete(id);
    if (mod && row) renderModDownload(row, mod);
    return;
  }
  const box = row.querySelector('.mod-transfer');
  if (box) {
    const percent = Math.min(100, Math.round((Date.now() - start) / sweepDuration * 100));
    box.querySelector('progress').value = percent;
    box.querySelector('span').textContent = percent + '%';
  }
  handle.raf = requestAnimationFrame(() => sweepFrame(id, start));
}

function startSweep(id) {
  if (modSweeps.has(id)) return;
  // Delay before sweeping so real downloads (which report byte progress quickly) never trigger it.
  const handle = { raf: 0, timer: setTimeout(() => {
    handle.timer = 0;
    handle.raf = requestAnimationFrame(() => sweepFrame(id, Date.now()));
  }, 250) };
  modSweeps.set(id, handle);
}
let pollingWorkshop = false;

function setWorkshopPaused(value) {
  workshopPaused = value;
  const key = value ? 'workshopResume' : 'workshopPause';
  $('mods-pause').dataset.text = key;
  label('mods-pause', tr(key));
}

$('mods-pause').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    setWorkshopPaused(await api.pauseWorkshop(!workshopPaused));
    updateLibrary();
  } catch (error) { setStatus('library-status', readable(error), true); }
  finally { button.disabled = false; }
};

async function pollWorkshop() {
  if (pollingWorkshop || libraryBusy) return;
  pollingWorkshop = true;
  try {
    const state = await api.workshopState();
    if (!state || libraryBusy || tab !== 'mods') return;
    if (!$('mods-pause').disabled) setWorkshopPaused(state.paused);
    const items = new Map(state.items.map(item => [item.id, item]));
    if (items.size !== library.length || library.some(mod => items.get(mod.id)?.updating !== mod.updating)) {
      await loadLibrary();
      return;
    }
    for (const mod of library) {
      if (!modBusy(mod)) continue;
      mod.progress = items.get(mod.id)?.progress;
      const row = $('library').querySelector('tr[data-id="' + mod.id + '"]');
      if (row) renderModDownload(row, mod);
    }
  } catch (error) { setStatus('library-status', readable(error), true); }
  finally { pollingWorkshop = false; }
}

function renderModDownload(row, mod) {
  const progress = workshopProgress.get(mod.id) || mod.progress;
  const hasReal = progress?.total > 0;
  const percent = hasReal ? Math.floor(100 * progress.downloaded / progress.total) : 0;
  const state = row.querySelector('.mod-state');
  if (modBusy(mod)) {
    if (!state.firstElementChild) {
      const meter = document.createElement('progress');
      meter.max = 100;
      meter.setAttribute('aria-label', tr('downloading'));
      const box = document.createElement('div');
      box.className = 'mod-transfer';
      box.append(meter, document.createElement('span'));
      state.replaceChildren(box);
    }
    if (hasReal) {
      stopSweep(mod.id);
      state.querySelector('progress').value = percent;
      state.querySelector('span').textContent = percent + '%';
    } else {
      if (!modSweeps.has(mod.id)) {
        state.querySelector('progress').value = 0;
        state.querySelector('span').textContent = '0%';
      }
      startSweep(mod.id);
    }
    state.title = hasReal ? fileSize(progress.downloaded) + ' / ' + fileSize(progress.total) : modState(mod);
  } else {
    stopSweep(mod.id);
    state.title = state.textContent = modState(mod);
  }
  // Dim only brand-new downloads; updates of installed mods stay at full brightness.
  row.classList.toggle('mod-new', modBusy(mod) && !mod.wasInstalled && !mod.installed);
}

api.onWorkshopProgress((id, progress) => {
  const mod = library.find(item => item.id === id);
  if (!mod) return;
  if (progress) workshopProgress.set(id, progress);
  else workshopProgress.delete(id);
  const row = $('library').querySelector('tr[data-id="' + CSS.escape(id) + '"]');
  if (row) renderModDownload(row, mod);
});

function showPickedCount() {
  label('picked-mod-label', tr('pickedCount', fmt(pickedMods.size)));
  if ($('picked-mods').open) renderPickedMods();
  $('launch-picked').disabled = joining;
  $('launch-picked').setAttribute('aria-disabled', String(joining || stoppingGame));
  $('mods-pick-all').disabled = libraryBusy || changingSubscriptions ||
    !library.some(mod => mod.installed && !pickedMods.has(mod.id));
  $('mod-reset').disabled = !pickedMods.size;
  $('mods-unsubscribe-picked').disabled = !pickedMods.size || changingSubscriptions;
}

function renderPickedMods() {
  const names = new Map([...library, ...(selectedMods ?? [])].map(mod => [mod.id, mod.name]));
  const entries = [...pickedMods].map(id => {
    const row = document.createElement('li');
    const name = names.get(id);
    const workshopId = 'Workshop #' + id;
    row.textContent = name || workshopId;
    if (name && name !== workshopId) {
      const detail = document.createElement('small');
      detail.textContent = workshopId;
      row.append(detail);
    }
    return row;
  });
  $('picked-mods-list').replaceChildren(...entries);
  label('picked-mods-status', !entries.length ? tr('noPickedMods') : libraryBusy ? tr('checkingMods') : '');
}

$('picked-mods').ontoggle = () => {
  if (!$('picked-mods').open) return;
  renderPickedMods();
  if (pickedMods.size && !library.length) loadLibrary();
};

function savePickedMods() {
  localStorage.setItem('fdzl-launch-mods', JSON.stringify([...pickedMods]));
  showPickedCount();
}

function checkbox(checked, disabled, description, change) {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.disabled = disabled;
  input.dataset.key = 'mod-check';
  input.setAttribute('aria-label', description);
  input.onchange = () => change(input.checked);
  return input;
}

function libraryRow(mod) {
  const row = document.createElement('tr');
  row.dataset.id = mod.id;
  row.classList.add('click-row');
  row.onclick = event => { if (!event.target.closest('button, input, a, .checkbox-cell')) toggleModInfo(mod, row); };
  const pick = checkbox(pickedMods.has(mod.id), !mod.installed, tr('chooseMod') + ' · ' + mod.name, checked => {
    if (checked) pickedMods.add(mod.id);
    else pickedMods.delete(mod.id);
    savePickedMods();
    $('library-scroll').scrollTop = 0;
    updateLibrary();
  });
  const hitbox = document.createElement('label');
  hitbox.append(pick);
  cell(row, '', 'checkbox-cell').append(hitbox);
  const name = button(mod.name, mod.name, () => toggleModInfo(mod, row), 'row-name cell-ellipsis');
  name.dataset.key = 'name';
  name.setAttribute('aria-expanded', String(modInfoFor === mod.id));
  row.insertCell().append(name);
  cell(row, '', 'mod-state');
  renderModDownload(row, mod);
  cell(row, fileSize(mod.bytes), 'muted');
  cell(row, mod.updated ? dateFormat.format(mod.updated) : '—', 'muted');
  const actions = row.insertCell();
  actions.className = 'row-actions';
  const link = iconButton('steam', tr('openWorkshop'), () => libraryAction('workshop', mod));
  const reload = iconButton('refresh', tr('refresh'), () => libraryAction('download', mod));
  const folder = iconButton('folder', tr('openFolder'), () => libraryAction('folder', mod));
  const remove = iconButton('close', tr('unsubscribe'), () => confirmUnsubscribe(mod));
  reload.disabled = mod.updating || libraryState.has(mod.id);
  folder.disabled = !mod.installed;
  if (modBusy(mod)) {
    const pause = iconButton(workshopPaused ? 'play' : 'pause', tr(workshopPaused ? 'workshopResume' : 'workshopPause'),
      () => $('mods-pause').click());
    actions.append(pause);
    if (!queuedJoin?.cancelled && queuedJoin?.modIds?.has(mod.id)) {
      actions.append(iconButton('stop', tr('cancelWaiting'), () => {
        if (queuedJoin) queuedJoin.cancelled = true;
        updateLibrary();
      }));
    }
    actions.append(link, remove);
  } else actions.append(link, reload, folder, remove);
  return row;
}

const modCovers = new Map();
let coverTimer;

function preloadCover(id, url) {
  const cached = modCovers.get(id);
  if (cached?.url === url && (cached.ready || cached.expires > Date.now())) {
    if (cached.ready) cached.expires = Date.now() + 300000;
    return cached;
  }
  const image = new Image();
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  const entry = { image, url, ready: false, expires: Date.now() + 300000 };
  entry.loaded = image.decode().then(() => { entry.ready = true; }).catch(() => {
    entry.expires = Date.now() + 15000;
  });
  modCovers.set(id, entry);
  if (modCovers.size > 96) modCovers.delete(modCovers.keys().next().value);
  return entry;
}

function scheduleModCovers() {
  clearTimeout(coverTimer);
  coverTimer = setTimeout(async () => {
    if (tab !== 'mods' || document.hidden) return;
    const scroll = $('library-scroll');
    const start = Math.max(0, Math.floor(scroll.scrollTop / rowHeight) - 3);
    const count = Math.min(50, Math.ceil(scroll.clientHeight / rowHeight) + 10);
    const ids = visibleMods.slice(start, start + count).map(mod => String(mod.id))
      .filter(id => !(modCovers.get(id)?.expires > Date.now()));
    if (!ids.length) return;
    const batch = await api.modPreviews(ids).catch(() => []);
    if (tab !== 'mods') return;
    for (const { id, preview } of batch) {
      if (!preview) continue;
      const entry = preloadCover(id, preview);
      if (String(modInfoFor) === id) modInfoEl?.showCover(entry);
    }
  }, 100);
}

let modInfoEl;
let modInfoFor;

function closeModInfo() {
  if (!modInfoEl) return;
  modInfoEl.previousElementSibling?.querySelector('.row-name')?.setAttribute('aria-expanded', 'false');
  modInfoEl.remove();
  modInfoEl = undefined;
  modInfoFor = undefined;
}

function modStatusKey(mod) {
  if (mod.updating || libraryState.get(mod.id) === 'download') return 'modInfoStatusUpdating';
  if (mod.needsUpdate) return 'modInfoStatusOutdated';
  if (mod.installed) return 'modInfoStatusReady';
  return 'modInfoStatusMissing';
}

function toggleModInfo(mod, row) {
  if (modInfoFor === mod.id) return closeModInfo();
  closeModInfo();
  modInfoFor = mod.id;
  const details = modInfoEl = document.createElement('tr');
  details.className = 'mod-info-row';
  const area = details.insertCell();
  area.colSpan = row.cells.length;
  const panel = document.createElement('div');
  panel.className = 'mod-info-panel';
  const cover = document.createElement('div');
  cover.className = 'mod-info-cover';
  const showCover = details.showCover = entry => {
    if (!entry || cover.firstChild === entry.image) return;
    if (entry.ready) {
      entry.image.alt = mod.name;
      cover.replaceChildren(entry.image);
    } else {
      entry.loaded.then(() => {
        if (modInfoEl !== details || modCovers.get(String(mod.id)) !== entry) return;
        if (entry.ready) showCover(entry);
        else showFallback();
      });
    }
  };
  function showFallback() {
    if (cover.firstChild) return;
    const fallback = document.createElement('span');
    fallback.className = 'icon';
    fallback.dataset.icon = 'box';
    cover.append(fallback);
  }
  showCover(modCovers.get(String(mod.id)));
  panel.append(cover);
  const updated = time => time ? new Date(time).toLocaleString(locale[language], {
    dateStyle: 'medium', timeStyle: 'short',
  }) : '—';
  const lines = [
    [tr('modInfoSourceLabel'), tr('modInfoSource')],
    [tr('modInfoAuthor'), tr('modInfoAuthorLoading'), 'author'],
    [tr('modInfoUpdated'), updated(mod.updated), 'updated'],
    [tr('modInfoSize'), fileSize(mod.bytes)],
    [tr('modInfoStatusLabel'), tr(modStatusKey(mod))],
    [tr('modInfoNetwork'), tr(mod.subscribed ? 'modInfoSubscribed' : 'modInfoUnsubscribed')],
  ];
  for (const [label, value, field] of lines) {
    const line = document.createElement('div');
    line.className = 'mod-info-line';
    const caption = document.createElement('span');
    caption.className = 'mod-info-label';
    caption.textContent = label;
    const text = document.createElement('span');
    text.className = 'mod-info-value';
    text.textContent = value;
    if (field) text.dataset.field = field;
    line.append(caption, text);
    panel.append(line);
  }
  area.append(panel);
  row.after(details);
  row.querySelector('.row-name').setAttribute('aria-expanded', 'true');
  details.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  api.modInfo(mod.id).catch(() => null).then(info => {
    if (modInfoEl !== details) return;
    panel.querySelector('[data-field="author"]').textContent = info?.author || tr('modInfoAuthorUnknown');
    if (info?.updated) panel.querySelector('[data-field="updated"]').textContent = updated(info.updated);
    if (info?.preview) showCover(preloadCover(String(mod.id), info.preview));
    else showFallback();
  });
}

document.addEventListener('click', event => {
  if (modInfoEl && !modInfoEl.contains(event.target) && !event.target.closest('.click-row')) closeModInfo();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeModInfo(); });
// The virtual list counts only mod rows. Keep the extra row out of its spacer arithmetic.
function restoreModInfo(body) {
  if (!modInfoEl) return;
  const owner = body.querySelector('tr[data-id="' + CSS.escape(modInfoFor) + '"]');
  if (owner) owner.after(modInfoEl);
  else closeModInfo();
}

const tableWindows = new Map();
function paint(view, force) {
  if (view === 'servers' ? !serverTab() : tab !== 'mods') return;
  const isServers = view === 'servers';
  const data = isServers ? visibleRows : visibleMods;
  const scroll = $(isServers ? 'server-scroll' : 'library-scroll');
  const body = $(isServers ? 'servers' : 'library');
  const first = Math.floor(scroll.scrollTop / rowHeight);
  const batch = 8;
  const start = Math.max(0, Math.min(data.length, (Math.floor(first / batch) - 1) * batch));
  const end = Math.min(data.length, start + Math.ceil(scroll.clientHeight / rowHeight) + batch * 3);
  const previous = tableWindows.get(view);
  if (!force && previous?.data === data && previous.start === start && previous.end === end) return;
  if (!isServers) {
    scheduleModCovers();
    modInfoEl?.remove();
  }
  const makeRow = isServers ? serverRow : libraryRow;
  if (!force && previous?.data === data && start < previous.end && end > previous.start) {
    const { before, after } = previous;
    // Keep rows still in view in place while the scroller is moving.
    for (let index = previous.start; index < Math.min(start, previous.end); index++) before.nextSibling.remove();
    for (let index = previous.end; index > Math.max(end, previous.start); index--) after.previousSibling.remove();
    const firstRow = before.nextSibling;
    for (let index = start; index < previous.start; index++) body.insertBefore(makeRow(data[index]), firstRow);
    for (let index = Math.max(previous.end, start); index < end; index++) body.insertBefore(makeRow(data[index]), after);
    before.firstElementChild.style.height = start * rowHeight + 'px';
    after.firstElementChild.style.height = (data.length - end) * rowHeight + 'px';
    tableWindows.set(view, { data, start, end, before, after });
    if (!isServers) restoreModInfo(body);
    if (isServers) scheduleVisibleDetails();
    return;
  }
  const active = document.activeElement;
  const activeRow = body.contains(active) && active.closest('tr[data-id]')?.dataset.id;
  const activeKey = active.dataset.key;
  const fragment = document.createDocumentFragment();
  function spacer(height) {
    const row = document.createElement('tr');
    row.className = 'spacer-row';
    row.setAttribute('aria-hidden', 'true');
    const area = row.insertCell();
    area.colSpan = isServers ? 8 : 6;
    area.className = 'spacer';
    area.style.height = height + 'px';
    fragment.append(row);
    return row;
  }
  const before = spacer(start * rowHeight);
  for (let index = start; index < end; index++) {
    const row = makeRow(data[index]);
    if (activeRow === data[index].id && activeKey) {
      const replacement = row.querySelector('[data-key="' + activeKey + '"]');
      if (replacement) requestAnimationFrame(() => replacement.focus({ preventScroll: true }));
    }
    fragment.append(row);
  }
  const after = spacer((data.length - end) * rowHeight);
  body.replaceChildren(fragment);
  tableWindows.set(view, { data, start, end, before, after });
  if (!isServers) restoreModInfo(body);
  if (isServers) scheduleVisibleDetails();
}

function paintMeasuredPings() {
  if (pingPaintPending || queuedRows || scrolling || !serverTab()) return;
  pingPaintPending = true;
  requestAnimationFrame(() => {
    pingPaintPending = false;
    if (queuedRows || scrolling || !serverTab()) return;
    const refreshed = new Map();
    for (const row of rows) {
      const updated = withMeasuredPing(row);
      if (updated !== row) refreshed.set(row.id, updated);
    }
    if (refreshed.size) applyServerDetails(refreshed, []);
  });
}

function stopVisiblePings() {
  pingGeneration++;
  clearTimeout(pingTimer);
  pingTimer = undefined;
  freshViewport = true;
  pingInFlight.clear();
  api.cancelVisiblePings().catch(() => {});
}

function updateVisiblePings() {
  if (document.hidden || queuedRows || !serverTab() || (scrolling && !freshViewport) || pingTimer) return;
  // Even with background queries paused during play, refresh the focused list.
  const background = automaticPingAllowed && !refreshing;
  if (!background && (!document.hasFocus() || joining || stoppingGame)) return;
  const offset = Math.max(0, Math.floor($('server-scroll').scrollTop / rowHeight));
  const limit = Math.ceil($('server-scroll').clientHeight / rowHeight) + 1;
  const inView = visibleRows.slice(offset, offset + limit);
  if (selected && $('server-dialog').open) inView.unshift(selected);
  if (freshViewport && inView.length) {
    for (const row of inView) checkedPings.delete(pingKey(row));
    freshViewport = false;
  }
  const generation = pingGeneration;
  const capacity = Math.min(background ? 8 : 4, options.threads || 8);
  const cycle = catalogCycle;
  for (const list of [inView, background ? pendingPingRows : []]) {
    for (const row of list) {
      if (pingInFlight.size >= capacity) return;
      const key = pingKey(row);
      if (!Number.isInteger(row.queryPort) || row.queryPort <= 0 ||
          pingInFlight.has(key) || checkedPings.get(key) > Date.now()) continue;
      pingInFlight.add(key);
      api.serverPing(row.id, row.queryPort).then(result => {
        if (generation !== pingGeneration || cycle !== catalogCycle) return;
        if (!result || result.paused) {
          checkedPings.set(key, Date.now() + (result?.paused ? 1000 : 15000));
          return;
        }
        const pingCheckedAt = Date.now();
        checkedPings.set(key, pingCheckedAt + visibleRefreshMs);
        pingResults.set(key, { ...result, name: serverTitle(result) || row.name,
          offline: Boolean(result.offline), provisional: Boolean(result.provisional), pingCheckedAt });
        paintMeasuredPings();
      }).catch(() => {
        if (generation === pingGeneration && cycle === catalogCycle) checkedPings.set(key, Date.now() + 15000);
      }).finally(() => {
        if (generation !== pingGeneration) return;
        pingInFlight.delete(key);
        if (!pingTimer && serverTab()) pingTimer = setTimeout(() => {
          pingTimer = undefined;
          updateVisiblePings();
        }, 120);
      });
    }
  }
}

function scheduleVisibleDetails() {
  updateVisiblePings();
  if (Date.now() < tabReadyAt) return;
  if (summaryTimer || refreshing || queuedRows || !serverTab() || summaryBusy || scrolling) return;
  summaryTimer = setTimeout(async () => {
    summaryTimer = null;
    if (Date.now() < tabReadyAt || refreshing || queuedRows || !serverTab() || summaryBusy || scrolling) return;
    const cycle = catalogCycle;
    const offset = Math.max(0, Math.floor($('server-scroll').scrollTop / rowHeight));
    const limit = Math.ceil($('server-scroll').clientHeight / rowHeight);
    const visible = visibleRows.slice(offset, offset + limit);
    const capacity = Math.min(3, options.threads || 8);
    const modIds = visible.filter(row =>
      !row.offline && !row.provisional && modCount(row) === null && !checkedSummaries.has(row.id))
      .slice(0, capacity).map(row => row.id);
    if (!modIds.length) return;
    for (const id of modIds) checkedSummaries.add(id);
    summaryBusy = true;
    const summaries = await api.modSummary(modIds).catch(() => []);
    summaryBusy = false;
    if (cycle !== catalogCycle) {
      scheduleVisibleDetails();
      return;
    }
    for (const summary of summaries) modSummaries.set(summary.id, summary);
    if (summaries.length) applyServerDetails(new Map(), summaries);
    scheduleVisibleDetails();
  }, 250);
}

function applyServerDetails(refreshed, summaries) {
  const updatedIds = new Set([...refreshed.keys(), ...summaries.map(summary => summary.id)]);
  const catalogFields = ['official', 'offline', 'country', 'map', 'version', 'name', 'players', 'slots',
    'password', 'modded', 'firstPerson'];
  let needsSort = scrolling || summaries.length > 0 && sort === 'modCount' ||
    refreshed.size > 0 && (sort === 'ping' || Number($('ping').value) > 0);
  const next = refreshed.size ? rows.map(row => {
    const updated = refreshed.get(row.id);
    if (!updated) return row;
    needsSort ||= catalogFields.some(key => row[key] !== updated[key]);
    return updated;
  }) : rows;
  if (needsSort) {
    setRows(next, true);
    return;
  }
  const table = tableWindows.get('servers');
  const previous = visibleRows;
  rows = next;
  if (refreshed.size) visibleRows = visibleRows.map(row => refreshed.get(row.id) || row);
  if (table?.data === previous) {
    table.data = visibleRows;
    for (let index = table.start, node = table.before.nextSibling; index < table.end; index++) {
      const old = node;
      node = old.nextSibling;
      const row = visibleRows[index];
      if (!updatedIds.has(row.id)) continue;
      const focus = old.contains(document.activeElement) && document.activeElement.dataset.key;
      const replacement = serverRow(row);
      old.replaceWith(replacement);
      if (focus) replacement.querySelector('[data-key="' + focus + '"]')?.focus({ preventScroll: true });
    }
  }
  if (selected && refreshed.has(selected.id)) {
    selected = refreshed.get(selected.id);
    updateDetailsHeader();
  }
}

function resetScrollAndFilter() {
  $('server-scroll').scrollTop = 0;
  updateServerList();
}

function toggleFavorite(id) {
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  localStorage.setItem('fdzl-favorites', JSON.stringify([...favorites]));
  updateServerList();
  if (selected?.id === id) updateDetailsHeader();
}

async function refreshOne(server, control) {
  control.disabled = true;
  try {
    const latest = { ...await api.refreshServer(server.id), pingCheckedAt: Date.now() };
    checkedPings.set(pingKey(latest), Date.now() + visibleRefreshMs);
    pingResults.delete(pingKey(server));
    setRows(rows.map(row => row.id === latest.id ? latest : row));
  } catch (error) {
    label('server-counts', server.name + ' · ' + readable(error));
  } finally {
    control.disabled = false;
  }
}

function refreshVisibleServers() {
  if (document.hidden) stopVisiblePings();
  else if (serverTab()) scheduleVisibleDetails();
}

const statusTimers = new Map();
function setStatus(id, message, dismiss = false) {
  clearTimeout(statusTimers.get(id));
  statusTimers.delete(id);
  label(id, message);
  if (dismiss) statusTimers.set(id, setTimeout(() => setStatus(id, ''), 3500));
}

async function copyAddress(id, status) {
  try {
    await api.copyAddress(id);
    setStatus(status, tr('copied'), true);
  } catch (error) {
    setStatus(status, readable(error), true);
  }
}

function updateDetailsHeader() {
  label('kind', tr(selected.official ? 'official' : 'community'));
  label('favorite', tr(favorites.has(selected.id) ? 'favorited' : 'favorite'));
  $('favorite').setAttribute('aria-pressed', String(favorites.has(selected.id)));
  label('server-name', serverTitle(selected));
  addFlagAndText($('server-address'), selected.country, selected.id);
  label('server-players', population(selected));
  label('server-ping', ping(selected));
  label('server-map', mapName(selected.map) || '—');
  show('password-field', selected.password);
}

function renderDetails() {
  updateDetailsHeader();
  label('join-status', joinState?.key ? tr(joinState.key) : joinState?.error ? readable(joinState.error) : '');
  label('mod-status', modError ? readable(modError) : !selectedMods ? tr('checkingMods') :
    selectedMods.some(mod => mod.updating) ? tr('downloading') : '');
  label('detail-mod-count', selectedMods ? fmt(selectedMods.length) : '');
  const current = [...$('mods').children];
  const id = selected.id;
  if (current.length !== (selectedMods?.length || 0) || selectedMods?.some((mod, index) =>
    current[index].dataset.id !== mod.id || current[index].lastElementChild.textContent !== modState(mod))) {
    $('mods').replaceChildren(...(selectedMods || []).map(mod => {
      const row = document.createElement('li');
      row.dataset.id = mod.id;
      const name = button(mod.name || mod.id, tr('openWorkshop'), () => api.workshop(id, mod.id)
        .catch(error => label('mod-status', readable(error))), 'mod-link');
      const state = document.createElement('span');
      state.textContent = modState(mod);
      row.append(name, state);
      return row;
    }));
  }
  show('retry-mods', Boolean(modError));
  show('download', pendingMods);
  $('download').disabled = requestingMods || Boolean(selectedMods?.some(mod => mod.updating));
  $('join-required').textContent = tr(pendingMods ? 'installAndJoin' : 'join');
  $('join-required').disabled = !selectedMods || joining || stoppingGame || requestingMods;
  $('join').disabled = joining || stoppingGame || requestingMods;
}

function openServer(server) {
  selected = server;
  selectedMods = null;
  modError = null;
  joinState = null;
  pendingMods = false;
  requestingMods = false;
  revision++;
  $('server-mod-list').open = true;
  setStatus('copy-status', '');
  renderDetails();
  $('server-dialog').showModal();
  if ((server.provisional || server.offline) && !(Date.now() - server.pingCheckedAt < visibleRefreshMs)) {
    refreshOne(server, document.createElement('button')).then(() => {
      if (selected?.id === server.id) loadMods();
    });
  } else loadMods();
}

async function loadMods() {
  if (!selected || checkingMods) return;
  const epoch = revision;
  checkingMods = true;
  try {
    const result = await api.mods(selected.id);
    if (epoch !== revision) return;
    selectedMods = result;
    modError = null;
    pendingMods = result.some(mod => !mod.installed);
    modSummaries.set(selected.id, { count: result.length, names: result.slice(0, 6).map(mod => mod.name) });
    updateServerList();
    renderDetails();
  } catch (error) {
    if (epoch !== revision) return;
    modError = error;
    pendingMods = false;
    renderDetails();
  } finally {
    checkingMods = false;
    if (epoch !== revision && selected) loadMods();
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  catalogCycle++;
  clearTimeout(summaryTimer);
  summaryTimer = null;
  checkedSummaries.clear();
  checkedPings.clear();
  pingResults.clear();
  modSummaries.clear();
  catalogError = null;
  $('refresh').disabled = true;
  renderServerStatus();
  let steamAvailable;
  try {
    const result = await api.catalog();
    steamAvailable = result.steamAvailable;
    catalogLoaded = true;
    catalogPartial = result.partial;
    queueCatalogRows(result.rows);
  } catch (error) {
    catalogError = error;
  } finally {
    refreshing = false;
    $('refresh').disabled = false;
    renderServerStatus();
    const retry = steamReadyDuringRefresh && steamAvailable !== true;
    steamReadyDuringRefresh = false;
    if (retry) refresh();
  }
}

function updateLibrary() {
  const query = $('mod-search').value.trim().toLowerCase();
  const tier = mod => modBusy(mod) ? 0 : pickedMods.has(mod.id) ? 1 : 2;
  visibleMods = library.filter(mod => !query || (mod.name + ' ' + mod.id).toLowerCase().includes(query))
    .sort((a, b) => tier(a) - tier(b) || collator.compare(a.name, b.name));
  label('library-count', tr('modCount', fmt(visibleMods.length)));
  const noMatches = Boolean(query || library.length);
  label('library-title', tr('noMatches'));
  show('library-title', !libraryBusy && !libraryError && noMatches);
  label('library-message', libraryBusy ? tr('checkingMods') : libraryError ? readable(libraryError) :
    noMatches ? tr('adjustFilters') : tr('noSubscriptions'));
  show('library-empty', !visibleMods.length);
  paint('mods', true);
}

async function loadLibrary() {
  if (libraryBusy) return;
  libraryBusy = true;
  libraryError = null;
  showPickedCount();
  updateLibrary();
  try { library = await api.library(); }
  catch (error) { libraryError = error; }
  finally {
    libraryBusy = false;
    showPickedCount();
    updateLibrary();
  }
}

async function libraryAction(action, mod) {
  if (action === 'workshop') {
    try { await api.libraryAction(action, mod.id); }
    catch (error) { setStatus('library-status', readable(error), true); }
    return;
  }
  if (mod && libraryState.has(mod.id) && action !== 'unsubscribe') return;
  if (mod) libraryState.set(mod.id, action);
  if (action === 'download') setStatus('library-status', tr('downloading') + ' · ' + mod.name);
  updateLibrary();
  try {
    const error = await api.libraryAction(action, mod?.id);
    if (error === false) return;
    if (error) throw new Error(error);
    if (action === 'unsubscribe') {
      if (queuedJoin?.modIds?.has(mod.id)) queuedJoin.cancelled = true;
      pickedMods.delete(mod.id);
      savePickedMods();
    }
    if (action === 'download') setStatus('library-status', tr('updateDone') + ' · ' + mod.name, true);
    if (action === 'download' || action === 'unsubscribe') await loadLibrary();
  } catch (error) {
    setStatus('library-status', readable(error));
  } finally {
    if (mod && libraryState.get(mod.id) === action) libraryState.delete(mod.id);
    if (action === 'download') workshopProgress.delete(mod.id);
    updateLibrary();
  }
}

function confirmAction(title, copy, action) {
  const dialog = $('confirm-dialog');
  dialog.returnValue = 'cancel';
  label('confirm-title', title);
  label('confirm-copy', copy);
  label('confirm-action', title);
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'yes') action();
  }, { once: true });
  dialog.showModal();
}

function confirmUnsubscribe(mod) {
  confirmAction(tr('unsubscribe'), tr('unsubscribeConfirm', mod.name), () => libraryAction('unsubscribe', mod));
}

function settingsValues() {
  return {
    directory: $('dayz-directory').value.trim(),
    profile: $('profile').value.trim(),
    parameters: $('extra-parameters').value.trim(),
    additionalMods: $('extra-mods').value.trim(),
    threads: $('query-threads').valueAsNumber,
    splash: $('no-splash').checked,
    pause: $('no-pause').checked,
    crosshairEnabled: $('crosshair-enabled').checked,
    repairBattleye: $('repair-battleye').checked,
    reshadeFix: $('reshade-fix').checked,
    video: { enabled: $('video-enabled').checked, output: $('video-output').value, size: $('video-size').value },
    noBenchmark: $('no-benchmark').checked,
    scriptDebug: $('script-debug').checked,
    runAsAdmin: $('run-as-admin').checked,
    launcherAdmin: $('launcher-admin').checked,
    trayOnClose: $('tray-on-close').checked,
    trayOnMinimize: $('tray-on-minimize').checked,
    trayOnLaunch: $('tray-on-launch').checked,
  };
}

const latencyMode = $('nvidia-latency');
const smoothMotion = $('nvidia-smooth');
let nvidiaBaseline;
let manualLatency = '0';

function nvidiaChange() {
  if (!nvidiaBaseline?.available) return undefined;
  const smooth = smoothMotion.value === '1';
  const latency = smooth ? 2 : Number(latencyMode.value);
  if (smooth !== nvidiaBaseline.smooth || latency !== nvidiaBaseline.latency) return { smooth, latency };
}

function showNvidiaProfile(state) {
  nvidiaBaseline = state;
  manualLatency = String(state?.latency ?? 0);
  smoothMotion.value = state?.smooth ? '1' : '0';
  latencyMode.value = state?.smooth ? '2' : manualLatency;
  settingsChanged();
}

smoothMotion.onchange = () => {
  if (smoothMotion.value === '1') {
    manualLatency = latencyMode.value;
    latencyMode.value = '2';
  } else latencyMode.value = manualLatency;
  settingsChanged();
};
latencyMode.onchange = settingsChanged;

// Undefined while the state of the game folder is unknown, so that saving never touches ReShade by accident.
function reshadeChange() {
  const checked = $('reshade-installed').checked;
  return !reshadeState || checked === (reshadeState !== 'none') ? undefined : checked;
}

function showReshadeState() {
  const present = Boolean(reshadeState) && reshadeState !== 'none';
  $('reshade-installed').checked = present;
  const caption = $('reshade-installed-label');
  caption.dataset.text = present ? 'reshadeInstalled' : 'reshadeInstall';
  caption.textContent = tr(caption.dataset.text);
}

function settingsChanged() {
  smoothMotion.disabled = savingSettings || !nvidiaBaseline?.smoothAvailable;
  latencyMode.disabled = savingSettings || !nvidiaBaseline?.available || smoothMotion.value === '1';
  $('reshade-installed').disabled = savingSettings || !reshadeState;
  $('reshade-fix').disabled = !reshadeState || !$('reshade-installed').checked;
  if (reshadeState && !$('reshade-installed').checked) $('reshade-fix').checked = false;
  $('video-fields').disabled = !$('video-enabled').checked || !displayModes.length;
  show('video-hint', $('video-enabled').checked && $('video-output').value === 'windowed');
  const unchanged = settingsBaseline === JSON.stringify(settingsValues()) && !Object.keys(profileChanges()).length &&
    editedReshadeHotkey === undefined && reshadeChange() === undefined && !nvidiaChange();
  $('settings-save').disabled = savingSettings || savingCrosshair || savingCrosshairVisibility || unchanged || !$('settings-form').checkValidity() ||
    ($('video-enabled').checked && !$('video-size').value);
}

function profileChanges() {
  return Object.fromEntries(['lean', 'mouse'].flatMap(key => {
    const toggle = $('profile-' + key);
    return toggle.disabled || toggle.checked === profileBaseline[key] ? [] : [[key, toggle.checked]];
  }));
}

const nicknameSegments = new Intl.Segmenter();

function profilePreview() {
  const field = $('profile');
  const preview = $('profile-preview');
  const expand = text => text.replace(/:([+\w-]+):/gu, (original, name) => {
    const key = name.toLowerCase();
    return Object.hasOwn(emojiShortcodes, key) ? emojiShortcodes[key] : original;
  });
  const displayName = expand(field.value);
  if (displayName !== field.value) {
    const caret = expand(field.value.slice(0, field.selectionStart)).length;
    field.value = displayName;
    field.setSelectionRange(caret, caret);
  }
  const graphemes = [...nicknameSegments.segment(displayName)].map(item => item.segment);
  let hasEmoji = false;
  preview.replaceChildren(...graphemes.map(part => {
    if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(part)) return part;
    hasEmoji = true;
    const points = [...part].filter(char => part.includes('\u200d') || char !== '\ufe0f');
    const code = points.map(char => char.codePointAt(0).toString(16)).join('-');
    const icon = document.createElement('img');
    icon.alt = part;
    icon.src = '../node_modules/@twemoji/svg/' + code + '.svg';
    const glyph = document.createElement('span');
    glyph.className = 'profile-glyph';
    glyph.append(part, icon);
    icon.addEventListener('error', () => glyph.replaceWith(part), { once: true });
    return glyph;
  }));
  field.classList.toggle('emoji-inline', hasEmoji);
  show('profile-preview', hasEmoji);
  preview.scrollLeft = field.scrollLeft;
}

function expandEmoji(event) {
  if (event.isComposing) return;
  profilePreview();
}

// The driver profile and the display modes take a few hundred milliseconds to read. The dialog opens
// with the last known values and rereads them once it is visible.
const slowSettings = new Map();
function readSlowSetting(name) {
  return api[name]().then(value => { slowSettings.set(name, value); return value; });
}
function loadSlowSetting(name, request, apply) {
  if (!slowSettings.has(name)) return readSlowSetting(name).then(value => { if (request === profileRequest) apply(value); });
  const known = slowSettings.get(name);
  apply(known);
  setTimeout(() => readSlowSetting(name).then(value => {
    // Never overwrite what the user is already editing.
    if (request === profileRequest && $('settings-save').disabled && !savingSettings &&
        JSON.stringify(value) !== JSON.stringify(known)) apply(value);
  }).catch(() => {}), 300);
  return Promise.resolve();
}

async function openSettings() {
  const request = ++profileRequest;
  const dialog = $('settings-dialog');
  $('dayz-directory').value = directory || '';
  $('profile').value = options.profile || 'Survivor';
  $('no-splash').checked = options.splash ?? true;
  $('no-pause').checked = Boolean(options.pause);
  $('crosshair-enabled').checked = Boolean(options.crosshairEnabled);
  $('repair-battleye').checked = Boolean(options.repairBattleye);
  currentReshadeHotkey = editedReshadeHotkey = undefined;
  $('reshade-clear').disabled = $('reshade-hotkey').disabled = true;
  $('reshade-hotkey').value = '';
  const loading = [];
  loading.push(api.reshadeHotkey().then(key => {
    if (request !== profileRequest) return;
    currentReshadeHotkey = key;
    $('reshade-hotkey').value = hotkeyName(key) ?? (key ? 'VK ' + key : '—');
    $('reshade-clear').disabled = $('reshade-hotkey').disabled = false;
  }).catch(error => {
    if (request === profileRequest) label('settings-status', readable(error));
  }));
  reshadeState = null;
  $('reshade-installed').checked = false;
  $('reshade-fix').checked = Boolean(options.reshadeFix);
  loading.push(api.reshadeState().then(state => {
    if (request !== profileRequest) return;
    reshadeState = state;
    showReshadeState();
    if (state === 'none') $('reshade-fix').checked = false;
    settingsBaseline = JSON.stringify({ ...JSON.parse(settingsBaseline), reshadeFix: $('reshade-fix').checked });
    settingsChanged();
  }).catch(() => {
    if (request === profileRequest) {
      // The game files could not be read: leave ReShade and its fix as they are.
      reshadeState = null;
      settingsChanged();
    }
  }));
  $('video-enabled').checked = Boolean(options.video?.enabled);
  $('video-output').value = options.video?.output || 'fullscreen';
  $('video-size').replaceChildren(new Option(options.video?.size?.replace('x', ' × ') || '', options.video?.size || ''));
  $('video-enabled').disabled = true;
  displayModes = [];
  $('no-benchmark').checked = Boolean(options.noBenchmark);
  $('script-debug').checked = Boolean(options.scriptDebug);
  $('run-as-admin').checked = Boolean(options.runAsAdmin);
  $('launcher-admin').checked = Boolean(options.launcherAdmin);
  $('tray-on-close').checked = Boolean(options.trayOnClose);
  $('tray-on-minimize').checked = Boolean(options.trayOnMinimize);
  $('tray-on-launch').checked = Boolean(options.trayOnLaunch);
  $('extra-parameters').value = options.parameters || '';
  $('extra-mods').value = options.additionalMods || '';
  $('query-threads').value = options.threads || 8;
  label('settings-status', '');
  label('profile-controls-status', '');
  for (const key of ['lean', 'mouse']) {
    const toggle = $('profile-' + key);
    toggle.checked = false;
    toggle.disabled = true;
  }
  profilePreview();
  settingsBaseline = JSON.stringify(settingsValues());
  showNvidiaProfile(null);
  loading.push(loadSlowSetting('nvidiaProfile', request, showNvidiaProfile).catch(() => {}));
  loading.push(loadSlowSetting('displayModes', request, ({ sizes, current }) => {
    displayModes = sizes;
    const size = sizes.some(item => item.key === options.video?.size) ? options.video.size :
      sizes.some(item => item.key === current) ? current : sizes[0]?.key;
    $('video-size').replaceChildren(...sizes.map(item => new Option(item.width + ' × ' + item.height, item.key)));
    if (size) $('video-size').value = size;
    $('video-enabled').disabled = !sizes.length && !$('video-enabled').checked;
    settingsBaseline = JSON.stringify({ ...JSON.parse(settingsBaseline), video: settingsValues().video });
    settingsChanged();
  }).catch(() => {
    if (request === profileRequest) $('video-enabled').disabled = !$('video-enabled').checked;
  }));
  loading.push(api.profileControls().then(current => {
    if (request !== profileRequest) return;
    profileBaseline = current;
    for (const key of ['lean', 'mouse']) {
      const toggle = $('profile-' + key);
      toggle.checked = current[key] === true;
      toggle.disabled = current[key] === null;
    }
    if (current.ambiguous || current.lean === null || current.mouse === null) {
      label('profile-controls-status', tr(current.ambiguous ? 'profileControlsAmbiguous' : 'profileControlsMissing'));
    }
    settingsChanged();
  }).catch(error => {
    if (request === profileRequest) label('profile-controls-status', readable(error));
  }));
  // Show the dialog with every switch already in place; a slow source fills in later.
  await Promise.race([Promise.all(loading), new Promise(resolve => setTimeout(resolve, 700))]);
  if (request === profileRequest && !dialog.open) dialog.showModal();
}

const crosshairFields = [...document.querySelectorAll('[data-crosshair]')];
const crosshairMode = $('crosshair-mode');
const crosshairPreset = $('crosshair-preset');
const crosshairPresetOrder = [
  'dot-2x2', 'dot-4x4', 'dot',
  'tiny-thin-circle', 'tiny-thick-circle', 'circle', 'circle-dot', 'circle-cross', '2-sectors-dot',
  'tiny-cross-1', 'tiny-cross', 'classic', 'cross-dot-small', 'cross-dot',
  'cross-diag-dot', 'cross-x-dot', 'workshop-cross',
  'chevron-small', 'chevron-medium', 'chevron-big',
  't-shape-dot', 't-shape-chevron', 'arrow-dot', 'square-cross-dot',
];
const presetOptions = new Map(Array.from(crosshairPreset.options, option => [option.value, option]));
for (const name of new Set([...crosshairPresetOrder, ...Object.keys(FDZLCrosshair.presets)])) {
  if (name === 'dayz') continue;
  const preset = FDZLCrosshair.presets[name];
  let option = presetOptions.get(name);
  if (!option) {
    option = new Option('', name);
    option.dataset.text = 'pixelPreset_' + name;
  }
  const title = document.createElement('span');
  title.dataset.text = option.dataset.text;
  delete option.dataset.text;
  const thumbnail = document.createElement('span');
  thumbnail.className = 'crosshair-thumbnail';
  thumbnail.setAttribute('aria-hidden', 'true');
  thumbnail.innerHTML = FDZLCrosshair.svg(preset);
  const spans = FDZLCrosshair.pixelSpans(preset.imagePreset);
  const radius = Math.max(12, ...spans.map(([x, y, width]) => Math.max(-x, x + width, -y, y + 1)));
  thumbnail.firstElementChild.setAttribute('viewBox', [ -radius, -radius, radius * 2, radius * 2 ].join(' '));
  option.replaceChildren(title, thumbnail);
  crosshairPreset.append(option);
}
let savedCrosshair;
let crosshairSaveTimer;
let savingCrosshair = false;
let checkingCrosshairMode = false;
let crosshairModeLocked = true;
const crosshairValues = [...document.querySelectorAll('[data-crosshair-value]')];
const crosshairGroups = [...document.querySelectorAll(
  '[data-crosshair-cross], [data-crosshair-stroke], [data-crosshair-unlinked], [data-crosshair-outline], [data-crosshair-geometry], [data-crosshair-chevron]')];
function paintCrosshair() {
  $('crosshair-preview').innerHTML = FDZLCrosshair.svg(crosshairDesign);
  const { shape, outline, linkAxes, imagePreset, layers } = crosshairDesign;
  label('crosshair-size-label', tr(shape === 'chevron' ? 'crosshairWidth' : shape !== 'cross' ? 'crosshairDiameter' :
    linkAxes ? 'crosshairArmLength' : 'crosshairVerticalSize'));
  $('crosshair-edit-shape').disabled = false;
  for (const group of crosshairGroups) {
    group.hidden = Boolean(imagePreset || layers) || group.hasAttribute('data-crosshair-cross') && shape !== 'cross' ||
      group.hasAttribute('data-crosshair-stroke') && shape === 'dot' ||
      group.hasAttribute('data-crosshair-unlinked') && linkAxes ||
      group.hasAttribute('data-crosshair-chevron') && shape !== 'chevron' ||
      group.hasAttribute('data-crosshair-outline') && !outline;
  }
  for (const value of crosshairValues) {
    value.textContent = crosshairDesign[value.dataset.crosshairValue].toLocaleString(locale[language]);
  }
}
function showCrosshairDesign(value) {
  crosshairDesign = FDZLCrosshair.normalize(value);
  for (const field of crosshairFields) {
    const part = crosshairDesign[field.dataset.crosshair];
    if (field.type === 'checkbox') field.checked = part;
    else field.value = part;
  }
  crosshairMode.value = crosshairDesign.mode;
  updateCrosshairModeOptions();
  const matched = Object.keys(FDZLCrosshair.presets).find(key =>
    JSON.stringify(FDZLCrosshair.normalize({ ...FDZLCrosshair.presets[key], mode: crosshairDesign.mode })) ===
      JSON.stringify(crosshairDesign)) || '';
  crosshairPreset.value = matched === 'dayz' ? 'workshop-cross' : matched;
  paintCrosshair();
  clearTimeout(crosshairSaveTimer);
  if (savedCrosshair && !savingCrosshair && !savingSettings && JSON.stringify(crosshairDesign) !== JSON.stringify(savedCrosshair)) {
    crosshairSaveTimer = setTimeout(persistCrosshair, 150);
  }
}

function updateCrosshairModeOptions() {
  const selectedMode = savedCrosshair?.mode ?? crosshairDesign.mode;
  for (const option of crosshairMode.options) {
    const mode = option.value;
    option.disabled = crosshairModeLocked ? mode !== selectedMode : mode === 'reshade' && !options.reshadeFix;
  }
  const external = crosshairDesign.mode === 'overlay';
  show('overlay-admin', !admin && external);
  updateOverlayAdmin();
  show('gamebar-setup', crosshairDesign.mode === 'gamebar');
  if (crosshairDesign.mode !== 'gamebar') $('gamebar-setup').open = false;
}

function updateOverlayAdmin() {
  label('overlay-admin-status', '');
  show('overlay-admin-enable', !admin);
  label('killfeed-admin-status', '');
  show('killfeed-admin-enable', !admin && $('killfeed-mode').value !== 'gamebar');
}

$('killfeed-admin-enable').onclick = $('overlay-admin-enable').onclick = async () => {
  const button = $('overlay-admin-enable');
  button.disabled = $('killfeed-admin-enable').disabled = true;
  label('overlay-admin-status', '');
  try {
    const result = await api.relaunchAdmin();
    admin = Boolean(result.admin);
    updateOverlayAdmin();
  } catch (error) {
    label('overlay-admin-status', readable(error));
    label('killfeed-admin-status', readable(error));
  } finally {
    button.disabled = $('killfeed-admin-enable').disabled = false;
  }
};

function showGameBarInstaller(button, status) {
  const action = status?.widget ? 'gameBarUpdateWidget' : 'gameBarInstallWidget';
  button.dataset.text = action;
  button.textContent = tr(action);
  button.hidden = !status?.gameBar || status.supportsKillfeed;
  button.disabled = !status?.installerAvailable || status.installing;
}

function bindGameBarInstaller(button, notice, refresh) {
  button.onclick = async () => {
    button.disabled = true;
    notice.hidden = false;
    notice.textContent = tr('gameBarInstalling');
    let error = '';
    try { await api.installGameBarWidget(); }
    catch (failure) { error = strings[failure.message] ? tr(failure.message) : readable(failure); }
    finally {
      await refresh(true);
      notice.textContent = error;
      notice.hidden = !error;
    }
  };
}

async function refreshGameBarStatus(refresh = false) {
  const button = $('gamebar-refresh');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const status = await api.gameBarStatus(refresh);
    label('gamebar-status', tr(!status ? 'gameBarUnknown' : !status.gameBar ? 'gameBarMissing' :
      !status.widget && !status.installerAvailable ? 'gameBarInstallerUnavailable' :
      !status.widget ? 'gameBarWidgetMissing' : 'gameBarWidgetInstalled'));
    showGameBarInstaller($('gamebar-install'), status);
    $('gamebar-open').disabled = !status?.gameBar;
    show('gamebar-checklist', Boolean(status?.widget));
    label('gamebar-running', tr(status?.running ? 'gameBarRunning' : 'gameBarNotRunning'));
    label('gamebar-pinned', tr(status?.pinned ? 'gameBarPinned' : 'gameBarNotPinned'));
    label('gamebar-click-through', tr(status?.clickThrough ? 'gameBarClickThrough' : 'gameBarNoClickThrough'));
  } catch (error) {
    label('gamebar-status', readable(error));
    showGameBarInstaller($('gamebar-install'), null);
    show('gamebar-checklist', false);
  } finally {
    button.disabled = false;
  }
}

let gameBarStatusTimer;
$('gamebar-setup').addEventListener('toggle', () => {
  clearInterval(gameBarStatusTimer);
  if ($('gamebar-setup').open) {
    refreshGameBarStatus(true);
    gameBarStatusTimer = setInterval(refreshGameBarStatus, 1500);
  }
});
$('gamebar-refresh').onclick = () => refreshGameBarStatus(true);
$('gamebar-open').onclick = () => api.openGameBar().catch(error => label('gamebar-status', readable(error)));
bindGameBarInstaller($('gamebar-install'), $('gamebar-install-notice'), refreshGameBarStatus);

function syncCrosshairMode() {
  if (savedCrosshair) savedCrosshair = FDZLCrosshair.availableDesign(savedCrosshair, options.reshadeFix);
  showCrosshairDesign(FDZLCrosshair.availableDesign(crosshairDesign, options.reshadeFix));
}

async function updateCrosshairModeLock() {
  if (checkingCrosshairMode) return;
  checkingCrosshairMode = true;
  try { crosshairModeLocked = await api.crosshairModeLocked(); }
  catch { crosshairModeLocked = true; }
  finally { checkingCrosshairMode = false; }
  crosshairMode.disabled = false;
  show('crosshair-mode-lock', crosshairModeLocked);
  if (crosshairModeLocked && savedCrosshair && crosshairDesign.mode !== savedCrosshair.mode) {
    showCrosshairDesign({ ...crosshairDesign, mode: savedCrosshair.mode });
  } else updateCrosshairModeOptions();
}
for (const field of crosshairFields) field.addEventListener('input', () => {
  const value = field.type === 'checkbox' ? field.checked : field.type === 'range' ? field.valueAsNumber : field.value;
  const key = field.dataset.crosshair;
  const next = { ...crosshairDesign, [key]: value };
  if (key === 'shape') {
    next.imagePreset = null;
    delete next.layers;
  }
  showCrosshairDesign(next);
});
crosshairPreset.onchange = event => {
  if (event.target.value) showCrosshairDesign({ ...FDZLCrosshair.presets[event.target.value], mode: crosshairDesign.mode });
};
crosshairMode.onchange = event => {
  if (crosshairModeLocked) return showCrosshairDesign(crosshairDesign);
  showCrosshairDesign(FDZLCrosshair.availableDesign({ ...crosshairDesign, mode: event.target.value }, options.reshadeFix));
  if (crosshairDesign.mode === 'gamebar') $('gamebar-setup').open = true;
};
const showCrosshairInGame = $('crosshair-show-in-game');
showCrosshairInGame.onchange = async () => {
  const enabled = showCrosshairInGame.checked;
  savingCrosshairVisibility = true;
  showCrosshairInGame.disabled = true;
  $('crosshair-enabled').disabled = true;
  settingsChanged();
  setStatus('crosshair-status', '');
  try {
    const result = await api.setCrosshairEnabled(enabled);
    options.crosshairEnabled = result.enabled;
    if ($('settings-dialog').open) {
      $('crosshair-enabled').checked = result.enabled;
      settingsBaseline = JSON.stringify({ ...JSON.parse(settingsBaseline), crosshairEnabled: result.enabled });
    }
    if (result.notice) setStatus('crosshair-status', tr(result.notice));
  } catch (error) {
    setStatus('crosshair-status', readable(error));
  } finally {
    savingCrosshairVisibility = false;
    showCrosshairInGame.checked = Boolean(options.crosshairEnabled);
    showCrosshairInGame.disabled = false;
    $('crosshair-enabled').disabled = false;
    settingsChanged();
  }
};
async function persistCrosshair() {
  if (savingSettings || savingCrosshair || !savedCrosshair) return;
  const submitted = crosshairDesign;
  savingCrosshair = true;
  settingsChanged();
  setStatus('crosshair-status', '');
  try {
    const result = await api.setCrosshair(submitted);
    savedCrosshair = result.design;
    if (result.notice) setStatus('crosshair-status', tr(result.notice));
    if (crosshairDesign === submitted) crosshairDesign = savedCrosshair;
  } catch (error) {
    if (crosshairDesign === submitted) crosshairDesign = savedCrosshair;
    setStatus('crosshair-status', readable(error));
  } finally {
    savingCrosshair = false;
    syncCrosshairMode();
    settingsChanged();
  }
}
showCrosshairDesign(crosshairDesign);
api.crosshair().then(design => {
  savedCrosshair = FDZLCrosshair.normalize(design);
  showCrosshairDesign(savedCrosshair);
}).catch(error => setStatus('crosshair-status', readable(error)));
window.addEventListener('focus', () => {
  if (tab === 'crosshair') updateCrosshairModeLock();
});
setInterval(() => {
  if (tab === 'crosshair' && !document.hidden) updateCrosshairModeLock();
}, 1000);

function renderUpdates() {
  const history = $('release-history');
  history.replaceChildren(...releaseHistory.map(entry => {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = 'FDZL ' + entry.version;
    const notes = document.createElement('p');
    notes.className = 'release-notes';
    notes.textContent = entry.notes;
    article.append(title, notes);
    return article;
  }));
  label('update-status', checkingUpdates ? tr('updatesWorking') : !updateResult ? '' : !updateResult.latest ?
    tr('updateUnavailable') : updateResult.available ? tr('updateAvailable', updateResult.latest) :
      tr('latestVersion', updateResult.current));
  const available = Boolean(updateResult?.available);
  const control = $('download-update');
  const [check, upgrade] = control.children;
  // The hidden label still reserves its width: a placeholder version keeps the size stable before a release is known.
  upgrade.textContent = tr('updateTo', available ? updateResult.latest : '0.00.00');
  check.classList.toggle('label-off', available);
  upgrade.classList.toggle('label-off', !available);
  control.classList.toggle('primary', available);
  control.setAttribute('aria-label', available ? upgrade.textContent : check.textContent);
  control.disabled = installingUpdate;
  $('updates').classList.toggle('has-update', available);
}

for (const control of document.querySelectorAll('[data-window]')) control.onclick = () => api.window(control.dataset.window);
api.onWindowMaximized(maximized => {
  document.querySelector('[data-window="maximize"] .icon').dataset.icon = maximized ? 'restore' : 'maximize';
});
for (const control of document.querySelectorAll('[data-close]')) control.onclick = () => $(control.dataset.close).close();
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('pointerdown', event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) {
    dialog.close();
  }
});
document.addEventListener('pointerdown', event => {
  if (!$('language').contains(event.target)) $('language').open = false;
  if (!$('launch-log').contains(event.target) && !$('stop-dayz').contains(event.target)) $('launch-log').open = false;
  if (!$('picked-mods').contains(event.target)) $('picked-mods').open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('language').open) {
    $('language').open = false;
    $('language-current').focus();
  }
  if (event.key === 'Escape' && $('picked-mods').open) {
    $('picked-mods').open = false;
    $('picked-mod-count').focus();
  }
});
for (const control of document.querySelectorAll('[data-lang]')) control.onclick = () => setLanguage(control.dataset.lang);
for (const control of document.querySelectorAll('[data-tab]')) control.onclick = () => {
  if (tab === control.dataset.tab) return;
  closeModInfo();
  saveFilters();
  if (serverTab()) stopVisiblePings();
  tab = control.dataset.tab;
  tabReadyAt = Date.now() + 240;
  clearTimeout(tabWorkTimer);
  tabWorkTimer = setTimeout(() => {
    tabReadyAt = 0;
    if (tab === 'mods') loadLibrary();
    else if (serverTab()) {
      paintMeasuredPings();
      scheduleVisibleDetails();
    }
  }, 240);
  for (const peer of document.querySelectorAll('[data-tab]')) peer.setAttribute('aria-pressed', String(peer === control));
  show('server-page', serverTab());
  show('mods-page', tab === 'mods');
  show('crosshair-page', tab === 'crosshair');
  show('killfeed-page', tab === 'killfeed');
  if (tab === 'crosshair') updateCrosshairModeLock();
  if (tab === 'mods' && library.length) updateLibrary();
  else if (serverTab()) { restoreFilters(); resetScrollAndFilter(); updateVisiblePings(); }
  tabAnimation?.cancel();
  if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    const page = $(serverTab() ? 'server-page' : tab + '-page');
    tabAnimation = page.animate([{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: 'none' }],
      { duration: 140, easing: 'ease-out' });
  }
};
for (const control of document.querySelectorAll('[data-sort]')) control.onclick = () => {
  const key = control.dataset.sort;
  descending = key === sort ? !descending : ['favorite', 'players', 'played', 'modCount'].includes(key);
  sort = key;
  for (const column of document.querySelectorAll('th[aria-sort]')) column.removeAttribute('aria-sort');
  control.parentElement.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
  saveFilters();
  resetScrollAndFilter();
};
for (const id of [...filterIds, ...checkIds]) $(id).onchange = () => {
  if (id === 'country') countryFilter = $('country').value;
  if (dynamicFilters.has(id)) (serverFilters[tab] ||= {})[id] = $(id).value;
  saveFilters();
  resetScrollAndFilter();
};
$('search').oninput = () => { saveFilters(); resetScrollAndFilter(); };
$('reset').onclick = () => {
  serverFilters[tab] = {};
  restoreFilters();
  saveFilters();
  resetScrollAndFilter();
};
$('mod-search').oninput = () => { $('library-scroll').scrollTop = 0; updateLibrary(); };
$('mods-pick-all').onclick = () => {
  for (const mod of library) if (mod.installed) pickedMods.add(mod.id);
  savePickedMods();
  $('mod-search').oninput();
};
$('mod-reset').onclick = () => {
  pickedMods.clear();
  savePickedMods();
  $('mod-search').oninput();
};
$('settings').onclick = openSettings;
$('updates').onclick = () => {
  $('updates-dialog').showModal();
  renderUpdates();
  if (Date.now() >= nextUpdateCheck) checkUpdates();
};
$('open-releases').onclick = () => api.openReleases().catch(error => label('update-status', readable(error)));
$('download-update').onclick = async event => {
  const control = event.currentTarget;
  if (!updateResult?.available) return checkUpdates(true);
  if (!updateResult.downloadAvailable) return $('open-releases').click();
  installingUpdate = true;
  control.disabled = true;
  label('update-status', tr('updateInstalling'));
  try { await api.downloadUpdate(); }
  catch (error) {
    label('update-status', readable(error));
    installingUpdate = false;
    control.disabled = false;
  }
};
async function checkUpdates(force = false) {
  if (checkingUpdates || !force && Date.now() < nextUpdateCheck) return;
  checkingUpdates = true;
  renderUpdates();
  try {
    const result = await api.checkUpdates();
    if (!result.latest) throw new Error();
    updateResult = result;
    if (result.history.length) {
      const versions = new Set(result.history.map(entry => entry.version));
      releaseHistory = [...result.history, ...releaseHistory.filter(entry => !versions.has(entry.version))];
      try { localStorage.setItem('fdzl-release-history', JSON.stringify(releaseHistory)); } catch {}
    }
  } catch { updateResult = { latest: null }; }
  finally {
    // Re-check at most once every 15 minutes so startup and reopening the window don't spam GitHub.
    nextUpdateCheck = Date.now() + (updateResult.latest ? 900000 : 60000);
    checkingUpdates = false;
    renderUpdates();
  }
}
$('settings-form').oninput = settingsChanged;
function hotkeyName(key) {
  if (key >= 48 && key <= 57 || key >= 65 && key <= 90) return String.fromCharCode(key);
  if (key >= 96 && key <= 105) return 'Num ' + (key - 96);
  if (key >= 112 && key <= 135) return 'F' + (key - 111);
  return {
    8: 'Backspace', 13: 'Enter', 19: 'Pause', 20: 'Caps Lock', 32: 'Space',
    33: 'Page Up', 34: 'Page Down', 35: 'End', 36: 'Home', 37: '←', 38: '↑', 39: '→', 40: '↓',
    45: 'Insert', 46: 'Delete', 93: 'Menu', 106: 'Num *', 107: 'Num +', 109: 'Num −',
    110: 'Num .', 111: 'Num /', 144: 'Num Lock', 145: 'Scroll Lock', 186: ';', 187: '=',
    188: ',', 189: '−', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'", 226: '<',
  }[key];
}

const hotkeyField = $('reshade-hotkey');
function resetReshadeHotkey() {
  if (savingSettings || hotkeyField.disabled) return;
  editedReshadeHotkey = currentReshadeHotkey === 36 ? undefined : 36;
  hotkeyField.blur();
  hotkeyField.value = 'Home';
  settingsChanged();
}
$('reshade-clear').onclick = resetReshadeHotkey;
hotkeyField.onfocus = () => { hotkeyField.value = ''; };
hotkeyField.onblur = () => {
  const key = editedReshadeHotkey ?? currentReshadeHotkey;
  hotkeyField.value = hotkeyName(key) ?? (key ? 'VK ' + key : '—');
};
hotkeyField.onkeydown = event => {
  if (event.key === 'Tab') return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') return resetReshadeHotkey();
  if (savingSettings || event.repeat || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey ||
      !hotkeyName(event.keyCode)) return;
  editedReshadeHotkey = event.keyCode;
  hotkeyField.blur();
  settingsChanged();
};
$('profile').addEventListener('input', expandEmoji);
$('profile').addEventListener('scroll', () => { $('profile-preview').scrollLeft = $('profile').scrollLeft; });
$('profile').addEventListener('compositionend', event => { expandEmoji(event); settingsChanged(); });
$('browse-installation').onclick = async () => {
  try {
    const found = await api.browseInstallation();
    if (found) {
      $('dayz-directory').value = found;
      settingsChanged();
    }
  } catch (error) { label('settings-status', readable(error)); }
};
async function workshopAll(action, control, picked) {
  const status = 'library-status';
  if (action === 'unsubscribe' && changingSubscriptions) return;
  if (action === 'unsubscribe') changingSubscriptions = true;
  control.disabled = true;
  showPickedCount();
  try {
    const accepted = await api.workshopAll(action, picked);
    if (action === 'unsubscribe') {
      if (accepted.some(id => queuedJoin?.modIds?.has(id))) queuedJoin.cancelled = true;
      for (const id of accepted) pickedMods.delete(id);
      savePickedMods();
      updateLibrary();
    }
    setStatus(status, tr('queued') + ' · ' + tr('modCount', fmt(accepted.length)), true);
    if (tab === 'mods') setTimeout(loadLibrary, 1600);
  } catch (error) {
    setStatus(status, readable(error));
  } finally {
    if (action === 'unsubscribe') changingSubscriptions = false;
    control.disabled = false;
    showPickedCount();
  }
}
$('mods-update-all').onclick = event => workshopAll('download', event.currentTarget);
function confirmBulkUnsubscribe(event) {
  const control = event.currentTarget;
  const picked = control.id === 'mods-unsubscribe-picked' ? [...pickedMods] : undefined;
  const key = picked ? 'unsubscribePicked' : 'unsubscribeAll';
  confirmAction(tr(key), tr(key + 'Confirm'), () => workshopAll('unsubscribe', control, picked));
}
for (const id of ['mods-unsubscribe-all', 'mods-unsubscribe-picked']) {
  $(id).onclick = confirmBulkUnsubscribe;
}
$('empty-settings').onclick = openSettings;
$('refresh').onclick = refresh;
$('workshop-browse').onclick = () => libraryAction('browse');
$('favorite').onclick = () => { if (selected) toggleFavorite(selected.id); };
$('copy-address').onclick = () => { if (selected) copyAddress(selected.id, 'copy-status'); };
$('retry-mods').onclick = loadMods;
$('server-dialog').addEventListener('close', () => {
  revision++;
  selected = null;
  pendingMods = false;
  requestingMods = false;
});
async function requestInstall() {
  if (!selected || requestingMods) return;
  const epoch = revision;
  requestingMods = true;
  renderDetails();
  try {
    await api.download(selected.id);
    if (epoch === revision) label('mod-status', tr('queued'));
  } catch (error) {
    if (epoch === revision) {
      joinState = { error };
      renderDetails();
    }
  } finally {
    if (epoch === revision) {
      requestingMods = false;
      renderDetails();
      loadMods();
    }
  }
}
$('download').onclick = requestInstall;
$('join-required').onclick = () => startJoin(null, pendingMods);
$('join').onclick = () => startJoin([...pickedMods]);

async function startJoin(picked, installFirst = false) {
  if (!selected || joining || stoppingGame) return;
  const { id } = selected;
  const password = '';
  installFirst ||= picked == null && Boolean(selected.offline || selected.provisional);
  $('server-dialog').close();
  return runLaunch({ id, password, picked, installFirst });
}

let previousLaunchLine;
function logLaunch(message, level = 'info', detail = '') {
  const line = message.replace(/[.…]+$/u, '');
  if (line === previousLaunchLine) return;
  previousLaunchLine = line;
  const now = new Date();
  const time = document.createElement('time');
  time.dateTime = now.toISOString();
  time.textContent = now.toLocaleTimeString(locale[language]);
  $('launch-time').dateTime = time.dateTime;
  label('launch-time', time.textContent);
  label('launch-status', line);
  $('launch-status').title = line;
  const entry = document.createElement('li');
  entry.dataset.level = level;
  entry.append(time, line);
  if (detail) {
    const explanation = document.createElement('p');
    explanation.textContent = detail;
    entry.append(explanation);
  }
  const history = $('launch-entries');
  history.prepend(entry);
  if (history.children.length > 250) history.lastElementChild.remove();
  $('clear-launch-log').disabled = false;
  show('launch-log-empty', false);
}
$('clear-launch-log').onclick = () => {
  $('launch-entries').replaceChildren();
  previousLaunchLine = undefined;
  $('clear-launch-log').disabled = true;
  show('launch-log-empty', true);
  $('launch-log').firstElementChild.focus();
};

function logLaunchError(stage, error) {
  const message = readable(error);
  const detail = error?.message?.trim().slice(0, 600);
  logLaunch(tr('launchErrorAt', stage, message), 'error', detail && detail !== message ? detail : '');
}

api.onLaunchProgress((stage, detail) => {
  if (detail) {
    logLaunch(tr(stage), 'error', detail);
    return;
  }
  if (activeLaunch?.stopRequested) return;
  if (activeLaunch) activeLaunch.stage = tr(stage);
  logLaunch(tr(stage));
});
api.onGameExited(() => {
  if (!stoppingGame) logLaunch(tr('dayzStopped'));
});
async function runLaunch({ id, address, password, picked, favorite = false, installFirst = false, installOnly = false }) {
  if (joining || stoppingGame) return;
  const job = { cancelled: false, stopRequested: false };
  activeLaunch = job;
  joining = true;
  showPickedCount();
  const log = (key, ...values) => {
    job.stage = tr(key, ...values);
    logLaunch(job.stage);
  };
  try {
    if (!installOnly) {
      log('checkingGame');
      await api.checkGameStopped();
    }
    if (job.cancelled) return;
    if (installFirst && !id) {
      log('findingServerMods');
      id = await api.resolveDirect(address);
    }
    if (job.cancelled) return;
    if (installFirst) {
      queuedJoin = job;
      log('requestingWorkshop');
      job.modIds = new Set(await api.download(id));
      if (tab === 'mods') updateLibrary();
      let deadline = Date.now() + 20 * 60_000;
      while (!job.cancelled) {
        const missing = (await api.mods(id)).filter(mod => !mod.installed).length;
        if (!missing) break;
        if (workshopPaused) deadline += 2000;
        if (Date.now() > deadline) throw new Error(tr('workshopTimeout'));
        log('waitingWorkshopCount', fmt(missing));
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (job.cancelled) {
        if (!job.stopRequested) log('cancelledLaunch');
        return;
      }
      queuedJoin = null;
      log('modsReady');
      if (installOnly) return;
    }
    if (favorite) {
      if (!id) id = await api.resolveDirect(address).catch(() => null);
      if (id && !favorites.has(id)) {
        favorites.add(id);
        localStorage.setItem('fdzl-favorites', JSON.stringify([...favorites]));
        updateServerList();
      }
    }
    log('launching');
    if (id) {
      const launchedMods = await api.join(id, password, picked);
      if (job.cancelled) return;
      if (picked == null) {
        pickedMods.clear();
        for (const modId of launchedMods) pickedMods.add(modId);
        savePickedMods();
        if (tab === 'mods') loadLibrary();
      }
    } else await api.launch(address, picked);
    if (job.cancelled) return;
    const historyId = id || (address && address.ip + ':' + address.port);
    if (historyId) {
      played[historyId] = Date.now();
      localStorage.setItem('fdzl-played', JSON.stringify(played));
      updateServerList();
    }
  } catch (error) {
    if (!job.stopRequested) {
      if (job.cancelled) log('cancelledLaunch');
      else logLaunchError(job.stage || tr('launching'), error);
    }
  } finally {
    queuedJoin = null;
    if (tab === 'mods') updateLibrary();
    joining = false;
    activeLaunch = undefined;
    showPickedCount();
    if (selected) renderDetails();
  }
}
$('stop-dayz').onclick = async () => {
  if (stoppingGame) return;
  stoppingGame = true;
  const job = activeLaunch;
  if (job) job.cancelled = job.stopRequested = true;
  $('stop-dayz').setAttribute('aria-disabled', 'true');
  showPickedCount();
  logLaunch(tr('stoppingDayz'));
  if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    $('launch-log').animate([{ opacity: .5 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
  }
  try {
    const stopped = await api.stopDayz();
    logLaunch(tr(stopped || job ? 'dayzStopped' : 'dayzNotRunning'));
  } catch (error) {
    logLaunchError(tr('stoppingDayz'), error);
  } finally {
    stoppingGame = false;
    $('stop-dayz').removeAttribute('aria-disabled');
    showPickedCount();
    if (selected) renderDetails();
  }
};

$('launch-picked').onclick = () => runLaunch({ picked: [...pickedMods] });
$('direct-open').onclick = () => $('direct-dialog').showModal();
$('direct-form').onsubmit = event => {
  event.preventDefault();
  if (joining || stoppingGame) return;
  const action = event.submitter?.value || 'required';
  const address = { ip: $('direct-ip').value.trim(), port: $('direct-port').valueAsNumber,
    password: $('direct-password').value };
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/u.test(address.ip) ||
      address.ip.split('.').some(part => Number(part) > 255 || String(Number(part)) !== part)) {
    label('direct-status', tr('invalidAddress'));
    return;
  }
  const favorite = $('direct-favorite').checked;
  $('direct-dialog').close();
  runLaunch({ address, password: address.password, favorite,
    installFirst: action !== 'picked', installOnly: action === 'install', picked: action === 'picked' ? [...pickedMods] : null });
};
$('direct-dialog').addEventListener('close', () => {
  $('direct-form').reset();
  label('direct-status', '');
});
$('settings-form').onsubmit = async event => {
  event.preventDefault();
  if (savingSettings || savingCrosshair || savingCrosshairVisibility) return;
  savingSettings = true;
  showCrosshairInGame.disabled = true;
  settingsChanged();
  const request = profileRequest;
  label('settings-status', '');
  try {
    const old = directory;
    const submitted = settingsValues();
    const { directory: edited, ...editedOptions } = submitted;
    const hotkey = editedReshadeHotkey;
    const dayzControls = profileChanges();
    const reshadeInstalled = reshadeChange();
    const nvidia = nvidiaChange();
    const saved = await api.setInstallation(edited, { ...editedOptions, dayzControls, reshadeHotkey: hotkey, reshadeInstalled, nvidia });
    ({ directory, launchOptions: options } = saved);
    if (request === profileRequest) {
      if (nvidia) {
        nvidiaBaseline = { ...nvidiaBaseline, ...nvidia };
        slowSettings.set('nvidiaProfile', nvidiaBaseline);
      }
      if (hotkey !== undefined) currentReshadeHotkey = hotkey;
      editedReshadeHotkey = undefined;
      reshadeState = saved.reshadeState;
      showReshadeState();
      settingsBaseline = JSON.stringify(submitted);
      profileBaseline = { ...profileBaseline, ...dayzControls };
      if (saved.crosshairNotice) label('settings-status', tr(saved.crosshairNotice));
    }
    if (!old || old !== directory) refresh();
  } catch (error) {
    if (request === profileRequest) label('settings-status', readable(error));
  } finally {
    savingSettings = false;
    showCrosshairInGame.checked = Boolean(options.crosshairEnabled);
    showCrosshairInGame.disabled = false;
    syncCrosshairMode();
    settingsChanged();
  }
};
let frame = 0;
for (const id of ['server-scroll', 'library-scroll']) $(id).addEventListener('scroll', () => {
  scrolling = true;
  clearTimeout(scrollIdle);
  scrollIdle = setTimeout(() => {
    scrolling = false;
    if (queuedRows) scheduleCatalogPaint();
    else {
      paintMeasuredPings();
      scheduleVisibleDetails();
    }
  }, 170);
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(tab === 'mods' ? 'mods' : 'servers'); });
}, { passive: true });
window.addEventListener('focus', () => { if (tab === 'mods' && Date.now() >= tabReadyAt) loadLibrary(); });
window.addEventListener('focus', refreshVisibleServers);
document.addEventListener('visibilitychange', refreshVisibleServers);
window.addEventListener('resize', () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => { frame = 0; paint(tab === 'mods' ? 'mods' : 'servers'); });
});
setInterval(() => {
  if (tab === 'mods' && !document.hidden) pollWorkshop();
  if (pendingMods && !requestingMods) loadMods();
  if (serverTab()) {
    if (queuedRows && !scrolling) scheduleCatalogPaint();
    paintMeasuredPings();
  }
  // Repaint if an update churn left the active list blank while rows exist.
  else if (tab === 'mods' && visibleMods.length && !$('library').querySelector('tr[data-id]')) paint('mods', true);
  scheduleVisibleDetails();
}, 2000);
api.onAutomaticPing(allowed => {
  automaticPingAllowed = allowed;
  if (allowed) {
    scheduleVisibleDetails();
  }
});
api.onSteamReady(() => {
  if (tab === 'mods') loadLibrary();
  if (refreshing) steamReadyDuringRefresh = true;
  else refresh();
});
api.onCatalogProgress(next => {
  if (refreshing) queueCatalogRows(next);
});
restoreFilters();
setLanguage(language);
// Check for a newer release when the launcher opens (cooldown-guarded), so the update dot is current.
checkUpdates();
api.installation().then(async result => {
  ({ directory, launchOptions: options } = result);
  launcherVersion = result.version;
  renderServerStatus();
  showCrosshairInGame.checked = Boolean(options.crosshairEnabled);
  showCrosshairInGame.disabled = false;
  admin = Boolean(result.admin);
  syncCrosshairMode();
  automaticPingAllowed ??= result.automaticPing;
  for (const name of ['nvidiaProfile', 'displayModes']) readSlowSetting(name).catch(() => {});
  const cached = await api.cachedCatalog([...favorites, ...Object.keys(played)]);
  if (cached.length) setRows(cached);
  return refresh();
}).catch(error => {
  catalogError = error;
  updateServerList();
});
