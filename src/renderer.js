const $ = id => document.getElementById(id);
const api = window.fdzl;
const formatter = new Intl.NumberFormat('ru');
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const pageSize = 60;
let rows = [];
let scope = 'all';
let sort = 'players';
let descending = true;
let page = 0;
let selected = null;
let generation = 0;
let directory = null;
let refreshing = false;
let modBusy = false;
let joining = false;
let watchMods = false;
let favorites = new Set();
try { favorites = new Set(JSON.parse(localStorage.getItem('fdzl-favorites') || '[]')); } catch {}

const show = (id, visible) => { $(id).hidden = !visible; };
const label = (id, value) => { $(id).textContent = value; };
const number = value => formatter.format(value);
const population = row => row.players + ' / ' + row.slots;

function renderRows() {
  const query = $('search').value.trim().toLowerCase();
  const map = $('map').value;
  let official = 0;
  let saved = 0;
  for (const row of rows) {
    if (row.official) official++;
    if (favorites.has(row.id)) saved++;
  }
  for (const [key, count] of Object.entries({ all: rows.length, official, community: rows.length - official, saved })) {
    label('count-' + key, number(count));
  }

  const visible = rows.filter(row => {
    if (scope === 'official' && !row.official || scope === 'community' && row.official ||
        scope === 'saved' && !favorites.has(row.id)) return false;
    if (map && map !== row.map || $('live').checked && row.players < 1) return false;
    return !query || [row.name, row.map, row.id].some(value => value.toLowerCase().includes(query));
  });
  visible.sort((a, b) => {
    const order = sort === 'name' || sort === 'map' ? collator.compare(a[sort], b[sort]) : a[sort] - b[sort];
    return (descending ? -order : order) || collator.compare(a.name, b.name);
  });

  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  page = Math.min(page, pages - 1);
  const start = page * pageSize;
  $('previous').disabled = page <= 0;
  $('next').disabled = page >= pages - 1;
  label('range', visible.length ? number(start + 1) + '–' + number(Math.min(start + pageSize, visible.length)) + ' из ' + number(visible.length) : '0 серверов');
  show('empty', !visible.length);
  if (rows.length && !visible.length) {
    label('empty-title', 'Нет совпадений');
    label('empty-copy', 'Измените фильтры или поисковый запрос.');
    show('empty-settings', false);
  }

  const fragment = document.createDocumentFragment();
  for (const server of visible.slice(start, start + pageSize)) {
    const row = document.createElement('tr');
    row.classList.toggle('selected', selected?.id === server.id);
    const name = document.createElement('button');
    name.className = 'row-name';
    name.textContent = (favorites.has(server.id) ? '★ ' : '') + server.name;
    name.title = server.name + ' · ' + server.id;
    name.setAttribute('aria-pressed', String(selected?.id === server.id));
    name.addEventListener('click', event => select(server, event.detail === 0));
    name.dataset.server = server.id;
    row.insertCell().append(name);
    const values = [server.map || '—', population(server), server.ping + ' мс'];
    for (const [index, value] of values.entries()) {
      const cell = row.insertCell();
      cell.textContent = value;
      cell.className = index ? 'number' : 'map-cell';
    }
    row.addEventListener('click', event => { if (event.target !== name) select(server); });
    fragment.append(row);
  }
  $('servers').replaceChildren(fragment);
}

function syncFavorite() {
  const saved = favorites.has(selected.id);
  $('favorite').setAttribute('aria-pressed', String(saved));
  label('favorite', saved ? '★ В избранном' : '☆ В избранное');
}

function select(server, restoreFocus = false) {
  selected = server;
  generation++;
  watchMods = false;
  show('unselected', !server);
  show('selection', Boolean(server));
  $('details').setAttribute('aria-labelledby', server ? 'server-name' : 'details-title');
  if (server) {
    label('kind', server.official ? 'Официальный' : 'Сообщество');
    label('server-name', server.name);
    label('server-address', server.id);
    label('server-players', population(server));
    label('server-ping', server.ping + ' мс');
    label('server-map', server.map || '—');
    label('join-status', '');
    $('password').value = '';
    show('password-field', server.password);
    syncFavorite();
    label('mod-status', 'Проверяем Workshop…');
    $('mods').replaceChildren();
    $('join').disabled = true;
    show('retry-mods', false);
    show('download', false);
    loadMods(true);
  }
  renderRows();
  if (restoreFocus) [...$('servers').querySelectorAll('button')].find(button => button.dataset.server === server.id)?.focus();
}

async function loadMods(quiet = false) {
  if (!selected || modBusy) return;
  const current = generation;
  const id = selected.id;
  modBusy = true;
  if (!quiet) {
    label('mod-status', 'Проверяем Workshop…');
    $('mods').replaceChildren();
    show('retry-mods', false);
    show('download', false);
    $('join').disabled = true;
  }
  try {
    const mods = await api.mods(id);
    if (current !== generation) return;
    const pending = mods.some(mod => !mod.installed);
    const updating = mods.some(mod => mod.updating);
    watchMods = pending;
    label('mod-status', !mods.length ? 'Сервер без модов' : updating ? 'Steam загружает или обновляет моды' :
      pending ? 'Для подключения нужны моды' : 'Все моды готовы');
    const active = document.activeElement?.dataset.mod;
    const displayed = mods.map(mod => {
      const row = document.createElement('li');
      const link = document.createElement('button');
      link.textContent = mod.name || 'Workshop ' + mod.id;
      link.dataset.mod = mod.id;
      link.onclick = () => api.workshop(id, mod.id).catch(error => label('mod-status', error.message));
      const state = document.createElement('span');
      state.textContent = mod.installed ? 'Установлен' : mod.updating ? 'Загрузка' :
        mod.subscribed ? 'Подписан' : 'Нужен';
      row.append(link, state);
      return row;
    });
    const currentRows = [...$('mods').children];
    if (currentRows.length !== displayed.length ||
        currentRows.some((row, index) => row.textContent !== displayed[index].textContent ||
          row.firstElementChild.dataset.mod !== displayed[index].firstElementChild.dataset.mod)) {
      $('mods').replaceChildren(...displayed);
      if (active) displayed.find(row => row.firstElementChild.dataset.mod === active)?.firstElementChild.focus();
    }
    show('download', pending);
    $('download').disabled = updating;
    $('join').disabled = pending || joining;
  } catch (error) {
    if (current !== generation) return;
    watchMods = false;
    label('mod-status', error.message);
    show('retry-mods', true);
    show('download', false);
    $('join').disabled = true;
  } finally {
    modBusy = false;
    if (current !== generation && selected) loadMods();
  }
}

function setRows(next) {
  rows = next;
  const option = $('map').value;
  const maps = [...new Set(rows.map(row => row.map).filter(Boolean))].sort(collator.compare);
  $('map').replaceChildren(new Option('Все карты', ''), ...maps.map(map => new Option(map, map)));
  $('map').value = maps.includes(option) ? option : '';
  renderRows();
}

api.onCatalogProgress(next => {
  if (!refreshing || !next.length) return;
  setRows(next);
  label('status', number(rows.length) + ' серверов · Обновляем каталог…');
});

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  $('refresh').disabled = true;
  label('status', 'Запрашиваем каталог Steam…');
  if (!rows.length) {
    label('empty-title', 'Загружаем серверы');
    label('empty-copy', 'Steam проверяет, какие серверы сейчас отвечают.');
    show('empty-settings', false);
  }
  try {
    const result = await api.catalog();
    setRows(result.rows);
    label('status', number(rows.length) + ' серверов из Steam' + (result.partial ? ' · Список частичный' : ''));
    if (!rows.length) {
      label('empty-title', 'Steam вернул пустой каталог');
      label('empty-copy', 'Повторите обновление через несколько секунд.');
    }
    const finalSelection = selected && rows.find(row => row.id === selected.id);
    if (selected && !finalSelection) select(null);
    else if (finalSelection) {
      selected = finalSelection;
      label('server-ping', finalSelection.ping + ' мс');
      label('server-players', population(finalSelection));
    }
  } catch (error) {
    label('status', rows.length ? 'Предыдущий список · ' + error.message : 'Каталог недоступен');
    if (!rows.length) {
      label('empty-title', 'Не удалось загрузить серверы');
      label('empty-copy', error.message);
      show('empty-settings', !directory);
      renderRows();
    }
  } finally {
    refreshing = false;
    $('refresh').disabled = false;
  }
}

function filter() {
  page = 0;
  document.querySelector('.table-scroll').scrollTop = 0;
  renderRows();
}

for (const control of document.querySelectorAll('[data-window]')) {
  control.onclick = () => api.window(control.dataset.window);
}
document.querySelector('.titlebar').ondblclick = event => {
  if (!event.target.closest('button')) api.window('maximize');
};
for (const control of document.querySelectorAll('[data-scope]')) {
  control.onclick = () => {
    scope = control.dataset.scope;
    for (const peer of document.querySelectorAll('[data-scope]')) {
      peer.setAttribute('aria-pressed', String(peer === control));
    }
    filter();
  };
}
for (const control of document.querySelectorAll('[data-sort]')) {
  control.onclick = () => {
    const key = control.dataset.sort;
    descending = key === sort ? !descending : key === 'players';
    sort = key;
    for (const column of document.querySelectorAll('th[aria-sort]')) column.removeAttribute('aria-sort');
    control.parentElement.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
    filter();
  };
}
$('search').oninput = filter;
$('map').onchange = filter;
$('live').onchange = filter;
$('previous').onclick = () => { page--; document.querySelector('.table-scroll').scrollTop = 0; renderRows(); };
$('next').onclick = () => { page++; document.querySelector('.table-scroll').scrollTop = 0; renderRows(); };
$('refresh').onclick = refresh;
$('retry-mods').onclick = () => loadMods();
$('favorite').onclick = () => {
  if (!selected) return;
  if (favorites.has(selected.id)) favorites.delete(selected.id);
  else favorites.add(selected.id);
  localStorage.setItem('fdzl-favorites', JSON.stringify([...favorites]));
  syncFavorite();
  renderRows();
};

$('download').onclick = async () => {
  const current = generation;
  $('download').disabled = true;
  try {
    await api.download(selected.id);
    if (current === generation) {
      label('mod-status', 'Запрос на установку отправлен в Steam');
      watchMods = true;
    }
  } catch (error) {
    if (current === generation) {
      label('mod-status', error.message);
      $('download').disabled = false;
    }
  }
};
$('join').onclick = async () => {
  const current = generation;
  joining = true;
  $('join').disabled = true;
  label('join-status', 'Запускаем DayZ…');
  try {
    await api.join(selected.id, $('password').value);
    if (generation === current) {
      $('password').value = '';
      label('join-status', 'Запуск передан BattlEye.');
    }
  } catch (error) {
    if (generation === current) label('join-status', error.message);
  } finally {
    joining = false;
    await loadMods(true);
  }
};
setInterval(() => { if (watchMods) loadMods(true); }, 2500);

function settings() {
  $('dayz-directory').value = directory || '';
  label('settings-status', '');
  $('settings-dialog').showModal();
}
$('settings').onclick = settings;
$('empty-settings').onclick = settings;
$('close-settings').onclick = () => $('settings-dialog').close();
$('settings-form').onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const input = $('dayz-directory').value.trim();
    if (input !== directory) directory = await api.setInstallation(input);
    $('settings-dialog').close();
    refresh();
  } catch (error) {
    label('settings-status', error.message);
  } finally {
    button.disabled = false;
  }
};

api.installation().then(result => {
  directory = result;
  return refresh();
}).catch(error => label('status', error.message));
