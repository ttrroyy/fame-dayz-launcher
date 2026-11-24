const $ = id => document.getElementById(id);
const api = window.fdzl;
const langs = ['ru', 'en', 'uk'];
const locale = { ru: 'ru-RU', en: 'en-GB', uk: 'uk-UA' };
const rowHeight = 43;
let language = localStorage.getItem('fdzl-language') || 'ru';
if (!langs.includes(language)) language = 'ru';
let numberFormat;
let dateFormat;
let collator;
let rows = [];
let visibleRows = [];
let library = [];
let visibleMods = [];
let sort = 'players';
let descending = true;
let tab = 'servers';
let selected;
let selectedMods;
let modError;
let joinState;
let revision = 0;
let directory;
let options = {};
let refreshing = false;
let catalogError;
let partial = false;
let catalogLoaded = false;
let libraryBusy = false;
let libraryError;
let pendingMods = false;
let checkingMods = false;
let joining = false;
const favorites = new Set(storage('fdzl-favorites', []));
const played = storage('fdzl-played', {});
const filterIds = ['scope', 'map', 'version', 'ping', 'camera', 'mod-filter'];
const checkIds = ['favorites', 'played', 'live', 'unlocked', 'not-full'];

function storage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function tr(key, ...values) {
  const text = strings[key]?.[langs.indexOf(language)] || key;
  return text.replace(/\{(\d+)\}/gu, (_, index) => values[index] ?? '');
}

function readable(error) {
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
const population = row => row.players + ' / ' + row.slots;
const ping = row => row.ping + ' ' + tr('ms');

function setLanguage(next) {
  language = next;
  localStorage.setItem('fdzl-language', next);
  document.documentElement.lang = next;
  numberFormat = new Intl.NumberFormat(locale[next]);
  dateFormat = new Intl.DateTimeFormat(locale[next], { month: 'short', day: 'numeric' });
  collator = new Intl.Collator(locale[next], { numeric: true, sensitivity: 'base' });
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.dataset.text);
  for (const element of document.querySelectorAll('[data-title]')) {
    element.title = tr(element.dataset.title);
    element.setAttribute('aria-label', element.title);
  }
  for (const element of document.querySelectorAll('[data-placeholder]')) element.placeholder = tr(element.dataset.placeholder);
  const current = $('language-current');
  current.firstElementChild.className = 'flag flag-' + next;
  current.lastElementChild.textContent = next.toUpperCase();
  for (const button of document.querySelectorAll('[data-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === next));
  }
  $('language').open = false;
  if (next) {
    updateOptions();
    updateServerList();
    updateLibrary();
    if (selected) renderDetails();
  }
}

function updateOptions() {
  for (const [id, key] of [['map', 'map'], ['version', 'version']]) {
    const control = $(id);
    const selectedValue = control.value;
    const values = [...new Set(rows.map(row => row[key]).filter(Boolean))].sort(collator.compare);
    if (control.options.length !== values.length + 1 ||
        values.some((value, index) => control.options[index + 1].value !== value)) {
      control.replaceChildren(new Option(tr('any'), ''), ...values.map(value => new Option(value, value)));
      control.value = values.includes(selectedValue) ? selectedValue : '';
    } else {
      control.options[0].textContent = tr('any');
    }
  }
}

function setRows(next) {
  rows = next;
  updateOptions();
  updateServerList();
  if (selected) {
    const fresh = next.find(row => row.id === selected.id);
    if (!fresh && $('server-dialog').open) $('server-dialog').close();
    else if (fresh) {
      selected = fresh;
      updateDetailsHeader();
    }
  }
}

function updateServerList() {
  const query = $('search').value.toLowerCase().trim();
  const scope = $('scope').value;
  const map = $('map').value;
  const version = $('version').value;
  const maxPing = Number($('ping').value);
  const camera = $('camera').value;
  const mods = $('mod-filter').value;
  const [saved, recent, populated, unlocked, notFull] = checkIds.map(id => $(id).checked);
  visibleRows = rows.filter(row => {
    if (scope === 'official' && !row.official || scope === 'community' && row.official) return false;
    if (saved && !favorites.has(row.id) || recent && !played[row.id]) return false;
    if (map && row.map !== map || version && row.version !== version || maxPing && row.ping > maxPing) return false;
    if (populated && !row.players || unlocked && row.password || notFull && row.players >= row.slots) return false;
    if (mods && (mods === 'modded') !== row.modded || camera && (camera === '1') !== row.firstPerson) return false;
    return !query || [row.name, row.map, row.id].some(value => value.toLowerCase().includes(query));
  });
  const score = (row, key) => {
    if (key === 'favorite') return Number(favorites.has(row.id));
    if (key === 'played') return played[row.id] || 0;
    return row[key];
  };
  visibleRows.sort((a, b) => {
    const order = sort === 'name' || sort === 'map' ? collator.compare(a[sort], b[sort]) : score(a, sort) - score(b, sort);
    return (descending ? -order : order) || collator.compare(a.name, b.name);
  });
  const official = rows.reduce((count, row) => count + Number(row.official), 0);
  const players = rows.reduce((count, row) => count + row.players, 0);
  label('status', refreshing ? rows.length ? tr('updatingCount', fmt(rows.length)) : tr('updating') :
    catalogError ? tr('offlineCatalog') : catalogLoaded ? tr('onlineCount', fmt(players)) : tr('checking'));
  label('range', tr('serverCount', fmt(visibleRows.length)));
  label('server-counts', tr('counts', fmt(official), fmt(rows.length - official)) + (partial ? ' · ' + tr('partial') : ''));
  show('empty', !visibleRows.length);
  const emptyTitle = refreshing ? 'updating' : catalogError ? 'offlineCatalog' : rows.length ? 'noMatches' : 'servers';
  label('empty-title', tr(emptyTitle));
  label('empty-copy', catalogError ? readable(catalogError) :
    refreshing ? tr('waitSteam') : rows.length ? tr('adjustFilters') : catalogLoaded ? tr('noRows') : tr('checking'));
  show('empty-settings', Boolean(catalogError && !directory));
  paint('servers', true);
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

function cell(row, text, className) {
  const target = row.insertCell();
  target.textContent = text;
  if (className) target.className = className;
  return target;
}

function serverRow(server) {
  const row = document.createElement('tr');
  row.dataset.id = server.id;
  const star = button(favorites.has(server.id) ? '★' : '☆', tr(favorites.has(server.id) ? 'favorited' : 'favorite'), () => toggleFavorite(server.id));
  star.dataset.key = 'favorite';
  star.setAttribute('aria-pressed', String(favorites.has(server.id)));
  row.insertCell().append(star);
  const name = button('', server.name + ' · ' + server.id, () => openServer(server), 'row-name');
  name.dataset.key = 'name';
  const title = document.createElement('strong');
  title.textContent = server.name;
  const sub = document.createElement('small');
  sub.textContent = server.id + (server.password ? ' · ' + tr('serverPassword') : '');
  name.append(title, sub);
  row.insertCell().append(name);
  cell(row, played[server.id] ? dateFormat.format(played[server.id]) : '—', 'muted');
  const map = document.createElement('span');
  map.className = 'cell-ellipsis';
  map.textContent = [server.map, server.time].filter(Boolean).join(' · ') || '—';
  map.title = map.textContent;
  row.insertCell().append(map);
  cell(row, population(server), 'numeric');
  cell(row, server.modded ? '◆' : '—', 'numeric muted').title = tr(server.modded ? 'modded' : 'vanilla');
  cell(row, ping(server), 'numeric');
  const actions = row.insertCell();
  actions.className = 'row-actions';
  const reload = button('⟳', tr('refresh'), () => refreshOne(server, reload));
  reload.dataset.key = 'refresh';
  const join = button('▶', tr('join'), () => openServer(server), 'symbol play');
  join.dataset.key = 'join';
  actions.append(reload, join);
  return row;
}

function modState(mod) {
  return tr(mod.installed ? 'installed' : mod.updating ? 'loading' : mod.subscribed ? 'subscribed' : 'missing');
}

function fileSize(bytes) {
  if (!bytes) return '—';
  const unit = bytes >= 1073741824 ? [1073741824, 'gigabyte'] :
    bytes >= 1048576 ? [1048576, 'megabyte'] : [1024, 'kilobyte'];
  return new Intl.NumberFormat(locale[language], { style: 'unit', unit: unit[1], maximumFractionDigits: 1 })
    .format(bytes / unit[0]);
}

const libraryState = new Set();
function libraryRow(mod) {
  const row = document.createElement('tr');
  row.dataset.id = mod.id;
  const name = button(mod.name, tr('openWorkshop'), () => libraryAction('workshop', mod), 'row-name cell-ellipsis');
  name.dataset.key = 'name';
  row.insertCell().append(name);
  cell(row, modState(mod));
  cell(row, fileSize(mod.bytes), 'muted');
  cell(row, mod.updated ? dateFormat.format(mod.updated) : '—', 'muted');
  const actions = row.insertCell();
  actions.className = 'row-actions';
  const reload = button('⟳', tr('refresh'), () => libraryAction('download', mod));
  const folder = button('▣', tr('openFolder'), () => libraryAction('folder', mod));
  const remove = button('×', tr('unsubscribe'), () => confirmUnsubscribe(mod));
  reload.disabled = mod.updating || libraryState.has(mod.id);
  folder.disabled = !mod.installed;
  actions.append(reload, folder, remove);
  return row;
}

const ranges = new Map();
function paint(view, force) {
  if (view !== tab) return;
  const isServers = view === 'servers';
  const data = isServers ? visibleRows : visibleMods;
  const scroll = $(isServers ? 'server-scroll' : 'library-scroll');
  const body = $(isServers ? 'servers' : 'library');
  const start = Math.max(0, Math.min(data.length, Math.floor(scroll.scrollTop / rowHeight) - 5));
  const end = Math.min(data.length, start + Math.ceil(scroll.clientHeight / rowHeight) + 12);
  const range = start + ':' + end;
  if (range === ranges.get(view) && !force) return;
  ranges.set(view, range);
  const active = document.activeElement;
  const activeRow = body.contains(active) && active.closest('tr[data-id]')?.dataset.id;
  const activeKey = active.dataset.key;
  const fragment = document.createDocumentFragment();
  function spacer(height) {
    if (!height) return;
    const row = document.createElement('tr');
    row.className = 'spacer-row';
    row.setAttribute('aria-hidden', 'true');
    const area = row.insertCell();
    area.colSpan = isServers ? 8 : 5;
    area.className = 'spacer';
    area.style.height = height + 'px';
    fragment.append(row);
  }
  spacer(start * rowHeight);
  for (let index = start; index < end; index++) {
    const row = isServers ? serverRow(data[index]) : libraryRow(data[index]);
    if (activeRow === data[index].id && activeKey) {
      const replacement = row.querySelector('[data-key="' + activeKey + '"]');
      if (replacement) requestAnimationFrame(() => replacement.focus({ preventScroll: true }));
    }
    fragment.append(row);
  }
  spacer((data.length - end) * rowHeight);
  body.replaceChildren(fragment);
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
    const latest = await api.refreshServer(server.id);
    setRows(rows.map(row => row.id === latest.id ? latest : row));
  } catch (error) {
    label('server-counts', server.name + ' · ' + readable(error));
  } finally {
    control.disabled = false;
  }
}

function updateDetailsHeader() {
  label('kind', tr(selected.official ? 'official' : 'community'));
  label('favorite', tr(favorites.has(selected.id) ? 'favorited' : 'favorite'));
  $('favorite').setAttribute('aria-pressed', String(favorites.has(selected.id)));
  label('server-name', selected.name);
  label('server-address', selected.id);
  label('server-players', population(selected));
  label('server-ping', ping(selected));
  label('server-map', selected.map || '—');
  show('password-field', selected.password);
}

function renderDetails() {
  updateDetailsHeader();
  label('join-status', joinState?.key ? tr(joinState.key) : joinState?.error ? readable(joinState.error) : '');
  label('mod-status', modError ? readable(modError) : !selectedMods ? tr('checkingMods') :
    selectedMods.some(mod => mod.updating) ? tr('downloading') : pendingMods ? tr('needsMods') :
      tr(selectedMods.length ? 'modsReady' : 'noMods'));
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
  $('download').disabled = Boolean(selectedMods?.some(mod => mod.updating));
  $('join').disabled = !selectedMods || pendingMods || Boolean(modError) || joining;
}

function openServer(server) {
  selected = server;
  selectedMods = null;
  modError = null;
  joinState = null;
  pendingMods = false;
  revision++;
  $('password').value = '';
  renderDetails();
  $('server-dialog').showModal();
  loadMods();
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
  catalogError = null;
  $('refresh').disabled = true;
  updateServerList();
  try {
    const result = await api.catalog();
    partial = result.partial;
    catalogLoaded = true;
    setRows(result.rows);
  } catch (error) {
    catalogError = error;
  } finally {
    refreshing = false;
    $('refresh').disabled = false;
    updateServerList();
  }
}

function updateLibrary() {
  const query = $('mod-search').value.trim().toLowerCase();
  visibleMods = library.filter(mod => !query || (mod.name + ' ' + mod.id).toLowerCase().includes(query))
    .sort((a, b) => collator.compare(a.name, b.name));
  label('library-count', tr('modCount', fmt(visibleMods.length)));
  label('library-message', libraryBusy ? tr('checkingMods') : libraryError ? readable(libraryError) :
    library.length ? tr('adjustFilters') : tr('noSubscriptions'));
  show('library-empty', !visibleMods.length);
  paint('mods', true);
}

async function loadLibrary() {
  if (libraryBusy) return;
  libraryBusy = true;
  libraryError = null;
  $('mods-reload').disabled = true;
  updateLibrary();
  try { library = await api.library(); }
  catch (error) { libraryError = error; }
  finally {
    libraryBusy = false;
    $('mods-reload').disabled = false;
    updateLibrary();
  }
}

async function libraryAction(action, mod) {
  if (mod && libraryState.has(mod.id)) return;
  if (mod) libraryState.add(mod.id);
  try {
    const error = await api.libraryAction(action, mod?.id);
    if (error) throw new Error(error);
    if (action === 'download' || action === 'unsubscribe') {
      label('library-status', tr('queued'));
      setTimeout(loadLibrary, 1600);
    }
  } catch (error) {
    label('library-status', readable(error));
  } finally {
    if (mod) libraryState.delete(mod.id);
  }
}

function confirmUnsubscribe(mod) {
  const dialog = $('confirm-dialog');
  dialog.returnValue = 'cancel';
  label('confirm-copy', tr('unsubscribeConfirm', mod.name));
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'yes') libraryAction('unsubscribe', mod);
  }, { once: true });
  dialog.showModal();
}

function openSettings() {
  $('dayz-directory').value = directory || '';
  $('profile').value = options.profile || '';
  $('no-splash').checked = options.splash ?? true;
  $('no-pause').checked = Boolean(options.pause);
  $('windowed').checked = Boolean(options.windowed);
  label('settings-status', '');
  $('settings-dialog').showModal();
}

for (const control of document.querySelectorAll('[data-window]')) control.onclick = () => api.window(control.dataset.window);
for (const control of document.querySelectorAll('[data-close]')) control.onclick = () => $(control.dataset.close).close();
for (const control of document.querySelectorAll('[data-lang]')) control.onclick = () => setLanguage(control.dataset.lang);
for (const control of document.querySelectorAll('[data-tab]')) control.onclick = () => {
  tab = control.dataset.tab;
  for (const peer of document.querySelectorAll('[data-tab]')) peer.setAttribute('aria-pressed', String(peer === control));
  show('server-page', tab === 'servers');
  show('mods-page', tab === 'mods');
  if (tab === 'mods') loadLibrary();
  else paint('servers', true);
};
for (const control of document.querySelectorAll('[data-sort]')) control.onclick = () => {
  const key = control.dataset.sort;
  descending = key === sort ? !descending : ['favorite', 'players', 'played', 'modded'].includes(key);
  sort = key;
  for (const column of document.querySelectorAll('th[aria-sort]')) column.removeAttribute('aria-sort');
  control.parentElement.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
  resetScrollAndFilter();
};
for (const id of [...filterIds, ...checkIds]) $(id).onchange = resetScrollAndFilter;
$('search').oninput = resetScrollAndFilter;
$('reset').onclick = () => {
  for (const id of filterIds) $(id).selectedIndex = 0;
  for (const id of checkIds) $(id).checked = false;
  $('search').value = '';
  resetScrollAndFilter();
};
$('mod-search').oninput = () => { $('library-scroll').scrollTop = 0; updateLibrary(); };
$('mod-reset').onclick = () => { $('mod-search').value = ''; $('mod-search').oninput(); };
$('settings').onclick = openSettings;
$('empty-settings').onclick = openSettings;
$('refresh').onclick = refresh;
$('mods-reload').onclick = loadLibrary;
$('workshop-browse').onclick = () => libraryAction('browse');
$('favorite').onclick = () => { if (selected) toggleFavorite(selected.id); };
$('retry-mods').onclick = loadMods;
$('server-dialog').addEventListener('close', () => {
  revision++;
  selected = null;
  pendingMods = false;
  $('password').value = '';
});
$('download').onclick = async () => {
  const epoch = revision;
  $('download').disabled = true;
  try {
    await api.download(selected.id);
    if (epoch === revision) label('mod-status', tr('queued'));
  } catch (error) {
    if (epoch === revision) {
      label('mod-status', readable(error));
      $('download').disabled = false;
    }
  }
};
$('join').onclick = async () => {
  const { id } = selected;
  const epoch = revision;
  joining = true;
  joinState = { key: 'launching' };
  renderDetails();
  try {
    await api.join(id, $('password').value);
    played[id] = Date.now();
    localStorage.setItem('fdzl-played', JSON.stringify(played));
    updateServerList();
    if (epoch === revision) {
      $('password').value = '';
      joinState = { key: 'launched' };
    }
  } catch (error) {
    if (epoch === revision) joinState = { error };
  } finally {
    joining = false;
    if (selected) renderDetails();
  }
};
$('settings-form').onsubmit = async event => {
  event.preventDefault();
  const control = event.submitter;
  control.disabled = true;
  try {
    const old = directory;
    const saved = await api.setInstallation($('dayz-directory').value, {
      profile: $('profile').value, splash: $('no-splash').checked, pause: $('no-pause').checked, windowed: $('windowed').checked,
    });
    ({ directory, launchOptions: options } = saved);
    $('settings-dialog').close();
    if (!old || old !== directory) refresh();
  } catch (error) {
    label('settings-status', readable(error));
  } finally {
    control.disabled = false;
  }
};
let frame = 0;
for (const id of ['server-scroll', 'library-scroll']) $(id).addEventListener('scroll', () => {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(tab); });
}, { passive: true });
window.addEventListener('resize', () => paint(tab, true));
setInterval(() => { if (pendingMods) loadMods(); }, 2500);
api.onCatalogProgress(next => { if (refreshing) setRows(next); });
setLanguage(language);
api.installation().then(result => {
  ({ directory, launchOptions: options } = result);
  return refresh();
}).catch(error => {
  catalogError = error;
  updateServerList();
});
