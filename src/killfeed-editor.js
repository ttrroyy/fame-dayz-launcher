(() => {
  const { bounds, channelLink, dragChanges, edges, gameBarWidth, normalize, shortcut, sourceUrl,
    alignLatestMessages } = KillfeedLayout;
  const screen = $('killfeed-screen');
  const viewport = $('killfeed-viewport');
  const box = $('killfeed-box');
  const preview = $('killfeed-preview');
  const shortcutInput = $('killfeed-shortcut');
  const clearShortcut = $('killfeed-clear-shortcut');
  const mode = $('killfeed-mode');
  const opacity = $('killfeed-opacity');
  const textScale = $('killfeed-text-scale');
  const link = $('killfeed-link');
  const clearLink = $('killfeed-clear-link');
  const toggles = [$('killfeed-enabled'), $('killfeed-settings-enabled')];
  const coordinates = [...$('killfeed-geometry').querySelectorAll('input')];
  const moveHandle = box.querySelector('.killfeed-move');
  const handles = [moveHandle];
  for (const edge of edges) {
    const handle = document.createElement('span');
    handle.dataset.fdzlKillfeedEdge = edge;
    handle.setAttribute('aria-hidden', 'true');
    box.append(handle);
    handles.push(handle);
  }
  let state;
  let draft;
  let gesture;
  let error;
  let settingsError;
  let editingLink = false;
  let linkTimer;
  let linkRevision = 0;
  let bindingShortcut = false;
  let zoomFactor = 1;
  let fitScale = 1;
  let previewScale = 1;
  let previewFrame;
  let pan;
  const measuredList = $('killfeed-preview-list');
  const measuredRow = measuredList.firstElementChild;
  const avatar = preview.querySelector('.fdzl-killfeed-avatar');
  const defaultAvatar = avatar.getAttribute('src');
  measuredList.addEventListener('error', event => {
    if (event.target.matches?.('.fdzl-killfeed-avatar') && event.target.getAttribute('src') !== defaultAvatar) {
      event.target.src = defaultAvatar;
    }
  }, true);

  function statuses() {
    const channel = state?.channelName;
    const disconnected = state?.settings.streamkitDisconnected;
    const invalidLink = error === 'killfeedInvalidLink';
    const linked = Boolean(channel || state?.settings.streamkitLinked);
    const status = (directoryBusy && !linked) ? 'streamkitPending' : (!invalidLink && error) || (disconnected && 'killfeedStreamkitDisconnected') ||
      (state?.loadError && 'killfeedLoadError') || (linked && 'killfeedConnected') ||
      (state?.settings.url && (state.settings.enabled ? 'killfeedWaiting' : 'killfeedSaved'));
    const action = linked ? 'killfeedDisconnectStreamKit' : 'killfeedConnectDiscord';
    const setup = $('killfeed-streamkit');
    setup.dataset.text = action;
    setup.textContent = tr(action);
    setup.disabled = directoryBusy;
    picker.hidden = !linked;
    $('killfeed-status').textContent = status ? tr(status) : '';
    $('killfeed-channel-name').textContent = channel ? '#' + channel : '';
    $('killfeed-channel-name').hidden = !channel;
    $('killfeed-link-status').textContent = invalidLink ? tr(error) : '';
    $('killfeed-link-status').hidden = !invalidLink;
    const shortcutStatus = settingsError || (state?.shortcutBusy && 'killfeedShortcutBusy');
    $('killfeed-settings-status').textContent = shortcutStatus ? tr(shortcutStatus) : '';
    const binding = state?.settings.shortcut;
    shortcutInput.value = bindingShortcut ? '' : (binding || '').replace('Super', 'Win');
    shortcutInput.placeholder = bindingShortcut ? tr('pressHotkey') : '';
  }

  function placeFrame() {
    if (!previewFrame) return;
    const { x, y, width, height } = previewFrame;
    const { left, top } = screen.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const snap = (value, origin) => Math.round((origin + value * previewScale) * dpr) / dpr - origin;
    const frameLeft = snap(x, left);
    const frameTop = snap(y, top);
    Object.assign(box.style, { left: frameLeft + 'px', top: frameTop + 'px',
      width: (snap(x + width, left) - frameLeft) + 'px',
      height: (snap(y + height, top) - frameTop) + 'px' });
    box.style.setProperty('--fdzl-outline-width', 1 / dpr + 'px');
  }

  function paint() {
    if (!state) return;
    const { x, y, width, baseWidth, height, mode, opacity: alpha, textScale: size } = draft || state.settings;
    preview.style.setProperty('--fdzl-opacity', alpha / 100);
    preview.style.setProperty('--fdzl-text-scale', size / 100);
    const display = state.gameDisplay || window.screen;
    const ratio = display.width / display.height;
    viewport.style.setProperty('--fdzl-display-ratio', ratio);
    screen.style.aspectRatio = ratio;
    fitScale = Math.min(1, (viewport.offsetWidth - 2) / display.width, (parseFloat(getComputedStyle(viewport).maxHeight) - 2) / display.height);
    const scale = fitScale * zoomFactor;
    if (scale > 0) {
      previewScale = scale;
      screen.style.width = Math.floor(display.width * scale) + 'px';
      const frame = previewFrame = bounds({ x, y, width, height }, { x: 0, y: 0, width: display.width, height: display.height });
      preview.style.setProperty('--fdzl-width-stretch', mode === 'gamebar' ? frame.width / gameBarWidth : width / baseWidth);
      placeFrame();
      preview.style.setProperty('--fdzl-preview-width', frame.width + 'px');
      preview.style.setProperty('--fdzl-preview-height', frame.height + 'px');
      preview.style.setProperty('--fdzl-preview-scale', scale);
      const listStyle = getComputedStyle(measuredList);
      const available = measuredList.clientHeight - parseFloat(listStyle.paddingTop) - parseFloat(listStyle.paddingBottom);
      const margin = parseFloat(getComputedStyle(measuredRow).marginBottom);
      if (measuredList.children.length === 1) measuredList.append(measuredRow.cloneNode(true));
      const rowHeight = measuredList.children[1].getBoundingClientRect().height / scale + margin;
      const entries = rowHeight > 0 ? Math.min(200, Math.max(2, Math.ceil(available / rowHeight) + 1)) : 2;
      while (measuredList.children.length < entries) measuredList.append(measuredRow.cloneNode(true));
      while (measuredList.children.length > entries) measuredList.lastElementChild.remove();
      alignLatestMessages(measuredList);
    }
    $('killfeed-opacity-value').textContent = alpha + '%';
    $('killfeed-text-scale-value').textContent = size + '%';
    opacity.value = alpha;
    textScale.value = size;
    const values = { x, y, width, height };
    for (const control of coordinates) control.value = values[control.name];
  }

  viewport.addEventListener('scroll', placeFrame);
  $('killfeed-page').addEventListener('scroll', placeFrame);
  window.addEventListener('resize', paint);
  viewport.addEventListener('wheel', event => {
    if (!state || gesture || pan || !event.deltaY) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const x = event.clientX - rect.left - viewport.clientLeft;
    const y = event.clientY - rect.top - viewport.clientTop;
    const targetX = (viewport.scrollLeft + x) / previewScale;
    const targetY = (viewport.scrollTop + y) / previewScale;
    zoomFactor = Math.max(1, Math.min(1.75 / fitScale, zoomFactor * (event.deltaY < 0 ? 1.18 : 1 / 1.18)));
    paint();
    viewport.scrollLeft = targetX * previewScale - x;
    viewport.scrollTop = targetY * previewScale - y;
  }, { passive: false });
  viewport.onpointerdown = event => {
    if (event.button !== 0 || event.target.closest('#killfeed-box')) return;
    viewport.setPointerCapture(event.pointerId);
    pan = { id: event.pointerId, x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
    viewport.classList.add('is-panning');
  };
  viewport.onpointermove = event => {
    if (pan?.id !== event.pointerId) return;
    viewport.scrollLeft = pan.x - event.clientX;
    viewport.scrollTop = pan.y - event.clientY;
  };
  viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = event => {
    if (pan?.id !== event.pointerId) return;
    pan = undefined;
    viewport.classList.remove('is-panning');
  };

  async function refreshKillfeedGameBar(refresh = false) {
    const refreshButton = $('killfeed-gamebar-refresh');
    const openButton = $('killfeed-open-gamebar');
    const installButton = $('killfeed-gamebar-install');
    if (refreshButton.disabled) return;
    refreshButton.disabled = true;
    try {
      const state = await api.gameBarStatus(refresh);
      const status = !state ? 'gameBarUnknown' : !state.gameBar ? 'gameBarMissing' :
        state.supportsKillfeed ? 'killfeedGameBarInstalled' :
        !state.installerAvailable ? 'gameBarInstallerUnavailable' :
        state.widget ? 'gameBarWidgetUpdateNeeded' : 'killfeedGameBarWidgetMissing';
      $('killfeed-gamebar-status').textContent = tr(status);
      openButton.disabled = !state?.gameBar || !state.supportsKillfeed;
      showGameBarInstaller(installButton, state);
    } catch (failure) {
      $('killfeed-gamebar-status').textContent = readable(failure);
      openButton.disabled = true;
      showGameBarInstaller(installButton, null);
    } finally {
      refreshButton.disabled = false;
    }
  }

  function update(value) {
    const first = !state;
    const last = state?.settings;
    const lastDisplay = state?.gameDisplay;
    if (state?.channelAvatar !== value.channelAvatar) {
      for (const icon of measuredList.querySelectorAll('.fdzl-killfeed-avatar')) {
        icon.src = value.channelAvatar || defaultAvatar;
      }
    }
    state = value;
    if (first) for (const input of [...coordinates, moveHandle, ...toggles, opacity, textScale, link, shortcutInput, mode]) input.disabled = false;
    mode.value = value.settings.mode;
    $('killfeed-admin-enable').hidden = admin || mode.value === 'gamebar';
    $('killfeed-gamebar-controls').hidden = mode.value !== 'gamebar';
    if (mode.value === 'gamebar' && last?.mode !== 'gamebar') refreshKillfeedGameBar(true);
    clearShortcut.disabled = !value.settings.shortcut;
    for (const toggle of toggles) toggle.checked = value.settings.enabled;
    if (!editingLink && last?.url !== value.settings.url) link.value = channelLink(value.settings.url);
    clearLink.hidden = !link.value;
    if (first || lastDisplay?.width !== value.gameDisplay?.width || lastDisplay?.height !== value.gameDisplay?.height ||
        coordinates.some(input => last[input.name] !== value.settings[input.name]) ||
        last.baseWidth !== value.settings.baseWidth || last.mode !== value.settings.mode ||
        last.opacity !== value.settings.opacity || last.textScale !== value.settings.textScale) paint();
    statuses();
  }

  async function save(change, area = 'editor') {
    error = undefined;
    if (area === 'settings') settingsError = undefined;
    try {
      update(await api.saveKillfeed(change));
      return true;
    } catch (failure) {
      const key = strings[failure.message] ? failure.message : 'killfeedStorageError';
      if (area === 'settings') settingsError = key;
      else error = key;
      update(state);
      return false;
    } finally {
      paint();
    }
  }

  for (const toggle of toggles) {
    toggle.onchange = () => save({ enabled: toggle.checked }, toggle.id === 'killfeed-settings-enabled' ? 'settings' : 'editor');
  }
  shortcutInput.onclick = () => shortcutInput.focus();
  shortcutInput.onfocus = () => {
    bindingShortcut = true;
    settingsError = undefined;
    statuses();
  };
  shortcutInput.onblur = () => {
    bindingShortcut = false;
    statuses();
  };
  shortcutInput.onkeydown = event => {
    if (!bindingShortcut || event.key === 'Tab' || event.repeat) return;
    event.preventDefault();
    if (event.key === 'Escape') {
      event.stopPropagation();
      shortcutInput.blur();
      return save({ shortcut: '' }, 'settings');
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const key = /^(?:Key[A-Z]|Digit[0-9])$/u.test(event.code) ? event.code.slice(-1) :
      ({ ArrowUp: 'Up', ArrowDown: 'Down', ArrowRight: 'Right', ArrowLeft: 'Left', ' ': 'Space' })[event.key] || event.key;
    const binding = shortcut([event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift',
      event.metaKey && 'Super', key].filter(Boolean).join('+'));
    if (binding) {
      shortcutInput.blur();
      save({ shortcut: binding }, 'settings');
    }
    else {
      settingsError = 'killfeedShortcutInvalid';
      statuses();
    }
  };
  clearShortcut.onclick = () => save({ shortcut: '' }, 'settings');
  mode.onchange = () => save({ mode: mode.value });
  $('killfeed-gamebar-refresh').onclick = () => refreshKillfeedGameBar(true);
  bindGameBarInstaller($('killfeed-gamebar-install'), $('killfeed-gamebar-install-notice'), refreshKillfeedGameBar);
  window.addEventListener('focus', () => {
    if (mode.value === 'gamebar' && !$('killfeed-page').hidden) refreshKillfeedGameBar(true);
  });
  $('killfeed-open-gamebar').onclick = () => api.openKillfeedGameBar().catch(failure => {
    settingsError = strings[failure.message] ? failure.message : 'killfeedGameBarOpenError';
    statuses();
  });
  const picker = $('discord-picker');
  const search = $('discord-search');
  const servers = $('discord-servers');
  let directoryBusy = false;
  let filterTimer;
  let filterRevision = 0;
  let groups = [];

  async function connect() {
    if (directoryBusy) return;
    directoryBusy = true;
    error = undefined;
    statuses();
    try {
      const guilds = await api.openKillfeedSetup();
      if (state.settings.streamkitDisconnected) return;
      groups = guilds.map(guild => {
        const section = document.createElement('details');
        const summary = document.createElement('summary');
        const badge = document.createElement('span');
        badge.className = 'discord-guild-icon';
        badge.textContent = (guild.name || '').trim().slice(0, 1).toUpperCase() || '#';
        if (/^(?:a_)?[0-9a-f]{32}$/u.test(guild.icon) && /^\d{17,20}$/u.test(guild.id)) {
          const image = document.createElement('img');
          image.alt = '';
          image.src = 'https://cdn.discordapp.com/icons/' + guild.id + '/' + guild.icon + '.webp?size=32';
          image.onload = () => { badge.textContent = ''; badge.classList.add('has-image'); };
          image.onerror = () => image.remove();
          badge.append(image);
        }
        summary.append(badge);
        const title = document.createElement('span');
        title.className = 'discord-guild-name';
        title.textContent = guild.name || '';
        summary.append(title);
        section.append(summary);
        let loading;
        async function populate() {
          const result = await api.killfeedChannels(guild.id);
          const items = result.map(channel => {
            const item = button('', channel.name, () => {
              link.value = 'https://discord.com/channels/' + guild.id + '/' + channel.id;
              editingLink = true;
              picker.open = false;
              commitLink(true);
            }, 'discord-channel');
            const name = document.createElement('span');
            name.className = 'discord-channel-name';
            name.textContent = channel.name;
            item.append(name);
            section.append(item);
            return item;
          });
          return items;
        }
        function load() {
          return loading ??= populate().catch(() => {
            loading = undefined;
            error = 'killfeedLoadError';
            statuses();
            return [];
          });
        }
        section.ontoggle = () => { if (section.open) load(); };
        return { section, load, guild };
      });
      servers.replaceChildren(...groups.map(group => group.section));
      picker.open = true;
    } catch { error = 'killfeedLoadError'; }
    finally { directoryBusy = false; statuses(); }
  }

  search.oninput = () => {
    const revision = ++filterRevision;
    clearTimeout(filterTimer);
    filterTimer = setTimeout(async () => {
      const query = search.value.trim().toLowerCase().replace(/^#/u, '');
      for (const { section, guild, load } of groups) {
        if (revision !== filterRevision || !picker.open) return;
        const match = guild.name.toLowerCase().includes(query);
        const items = query && !match ? await load() : [...section.querySelectorAll('button')];
        if (revision !== filterRevision) return;
        for (const item of items) item.hidden = !match && !item.textContent.toLowerCase().includes(query);
        section.hidden = !match && !items.some(item => !item.hidden);
        section.open = Boolean(query && !match && !section.hidden);
      }
    }, 350);
  };
  picker.ontoggle = () => {
    if (picker.open && !groups.length) connect();
    else if (picker.open) search.oninput();
  };
  $('killfeed-streamkit').onclick = async () => {
    if (!state?.settings.streamkitLinked && !state?.channelName) return connect();
    if (await save({ streamkitDisconnected: true })) {
      filterRevision++;
      picker.open = false;
      search.value = '';
      groups = [];
      servers.replaceChildren();
    }
  };

  async function commitLink(finalize = false) {
    clearTimeout(linkTimer);
    const revision = ++linkRevision;
    const typed = link.value.trim();
    const url = sourceUrl(typed);
    if (typed && !url) {
      if (finalize) {
        error = 'killfeedInvalidLink';
        statuses();
      }
      return;
    }
    if (!typed && !finalize) return;
    if (!await save({ url }) || revision !== linkRevision) return;
    if (finalize) {
      editingLink = false;
      link.value = channelLink(state.settings.url);
      clearLink.hidden = !link.value;
    }
  }

  link.oninput = () => {
    editingLink = true;
    clearLink.hidden = !link.value;
    if (error === 'killfeedInvalidLink') {
      error = undefined;
      statuses();
    }
    ++linkRevision;
    clearTimeout(linkTimer);
    if (sourceUrl(link.value)) linkTimer = setTimeout(commitLink, 350);
  };
  link.onblur = event => { if (editingLink && event.relatedTarget !== clearLink) commitLink(true); };
  $('killfeed-source').onsubmit = event => {
    event.preventDefault();
    commitLink(true);
  };
  clearLink.onmousedown = event => event.preventDefault();
  clearLink.onclick = () => {
    editingLink = true;
    link.value = '';
    clearLink.hidden = true;
    link.focus();
    commitLink(true).then(() => {
      if (state.settings.url && !link.value && error) {
        editingLink = false;
        link.value = channelLink(state.settings.url);
        clearLink.hidden = false;
      }
    });
  };

  for (const [control, key] of [[opacity, 'opacity'], [textScale, 'textScale']]) {
    control.oninput = () => {
      draft = normalize({ [key]: Number(control.value) }, state.settings);
      paint();
    };
    control.onchange = () => {
      const value = Number(control.value);
      draft = undefined;
      save({ [key]: value });
    };
  }
  for (const control of coordinates) control.onchange = () => save({ [control.name]: control.valueAsNumber });

  for (const handle of handles) {
    const edge = handle.dataset.fdzlKillfeedEdge || 'move';
    handle.onpointerdown = event => {
      if (!state || gesture || event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, layout: state.settings };
    };
    handle.onpointermove = event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = (event.clientX - gesture.x) * 100 / screen.clientWidth;
      const dy = (event.clientY - gesture.y) * 100 / screen.clientHeight;
      draft = normalize(dragChanges(edge, dx, dy, gesture.layout), gesture.layout);
      paint();
    };
    const finish = event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const { layout, x, y } = gesture;
      gesture = undefined;
      draft = undefined;
      if (event.type === 'pointerup') {
        save(dragChanges(edge, (event.clientX - x) * 100 / screen.clientWidth,
          (event.clientY - y) * 100 / screen.clientHeight, layout));
      } else {
        paint();
      }
    };
    handle.onpointerup = finish;
    handle.onpointercancel = finish;
    handle.onlostpointercapture = finish;
    handle.onkeydown = event => {
      const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
      const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
      if (!dx && !dy) return;
      event.preventDefault();
      save(dragChanges(edge, dx, dy, state.settings));
    };
  }

  new ResizeObserver(paint).observe(viewport);
  new MutationObserver(() => { statuses(); paint(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  api.onKillfeedState(update);
  api.killfeedState().then(update).catch(() => {
    error = 'killfeedStorageError';
    statuses();
  });
})();
