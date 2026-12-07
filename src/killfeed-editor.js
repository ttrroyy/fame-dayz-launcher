(() => {
  const { bounds, channelLink, normalize, shortcut, sourceUrl } = KillfeedLayout;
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
  const handles = [...box.querySelectorAll('button')];
  let state;
  let draft;
  let gesture;
  let error;
  let settingsError;
  let editingLink = false;
  let linkTimer;
  let linkRevision = 0;
  let bindingShortcut = false;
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
    const status = (!invalidLink && error) || (disconnected && 'killfeedStreamkitDisconnected') ||
      (state?.loadError && 'killfeedLoadError') || (channel && 'killfeedConnected') ||
      (state?.settings.url && (state.settings.enabled ? 'killfeedWaiting' : 'killfeedSaved'));
    const action = channel ? 'killfeedDisconnectStreamKit' : 'killfeedConnectDiscord';
    const setup = $('killfeed-streamkit');
    setup.dataset.text = action;
    setup.textContent = tr(action);
    $('killfeed-connect-hint').hidden = Boolean(channel);
    $('killfeed-status').textContent = status ? tr(status) : '';
    $('killfeed-channel-name').textContent = channel ? '#' + channel : '';
    $('killfeed-channel-name').hidden = !channel;
    $('killfeed-link-status').textContent = invalidLink ? tr(error) : '';
    $('killfeed-link-status').hidden = !invalidLink;
    const shortcutStatus = settingsError || (state?.shortcutBusy && 'killfeedShortcutBusy');
    $('killfeed-settings-status').textContent = shortcutStatus ? tr(shortcutStatus) : '';
    const binding = state?.settings.shortcut;
    const shortcutLabel = bindingShortcut ? 'pressHotkey' : binding ? 'killfeedAssignedShortcut' : 'killfeedAssignShortcut';
    shortcutInput.textContent = tr(shortcutLabel, binding?.replace('Super', 'Win'));
  }

  function paint() {
    if (!state) return;
    const { x, y, width, height, opacity: alpha, textScale: size } = draft || state.settings;
    preview.style.setProperty('--fdzl-opacity', alpha / 100);
    preview.style.setProperty('--fdzl-text-scale', size / 100);
    const display = state.gameDisplay || window.screen;
    const ratio = display.width / display.height;
    viewport.style.setProperty('--fdzl-display-ratio', ratio);
    screen.style.aspectRatio = ratio;
    const scale = viewport.clientWidth ? screen.clientWidth / display.width : 0;
    if (scale > 0) {
      const frame = bounds({ x, y, width, height }, { x: 0, y: 0, width: display.width, height: display.height });
      Object.assign(box.style, { left: frame.x * scale + 'px', top: frame.y * scale + 'px',
        width: frame.width * scale + 'px', height: frame.height * scale + 'px' });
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
      measuredList.scrollTop = measuredList.scrollHeight;
      const visible = measuredList.getBoundingClientRect();
      const count = [...measuredList.children].filter(row => {
        const area = row.getBoundingClientRect();
        return area.top >= visible.top - .5 && area.bottom <= visible.bottom + .5;
      }).length;
      $('killfeed-capacity').textContent = tr('killfeedCapacity', count, display.width, display.height);
    }
    $('killfeed-opacity-value').textContent = alpha + '%';
    $('killfeed-text-scale-value').textContent = size + '%';
    opacity.value = alpha;
    textScale.value = size;
    const values = { x, y, width, height };
    for (const control of coordinates) control.value = values[control.name];
  }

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
    if (first) for (const input of [...coordinates, ...handles, ...toggles, opacity, textScale, link, shortcutInput, mode]) input.disabled = false;
    mode.value = value.settings.mode;
    $('killfeed-window-hint').hidden = mode.value === 'gamebar';
    $('killfeed-gamebar-controls').hidden = mode.value !== 'gamebar';
    $('killfeed-shortcut-hint').hidden = mode.value === 'gamebar';
    $('killfeed-gamebar-shortcut-hint').hidden = mode.value !== 'gamebar';
    if (mode.value === 'gamebar' && last?.mode !== 'gamebar') refreshKillfeedGameBar(true);
    clearShortcut.disabled = !value.settings.shortcut;
    for (const toggle of toggles) toggle.checked = value.settings.enabled;
    if (!editingLink && last?.url !== value.settings.url) link.value = channelLink(value.settings.url);
    clearLink.hidden = !link.value;
    if (first || lastDisplay?.width !== value.gameDisplay?.width || lastDisplay?.height !== value.gameDisplay?.height ||
        coordinates.some(input => last[input.name] !== value.settings[input.name]) ||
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
  shortcutInput.onclick = () => {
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
      bindingShortcut = false;
      statuses();
      return;
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const key = /^(?:Key[A-Z]|Digit[0-9])$/u.test(event.code) ? event.code.slice(-1) : event.key;
    const binding = shortcut([event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift',
      event.metaKey && 'Super', key].filter(Boolean).join('+'));
    if (binding) {
      bindingShortcut = false;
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
  $('killfeed-streamkit').onclick = () => {
    if (state?.channelName) return save({ streamkitDisconnected: true });
    error = undefined;
    statuses();
    return api.openKillfeedSetup().catch(() => {
      error = 'killfeedLoadError';
      statuses();
    });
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
    const resize = handle.classList.contains('killfeed-resize');
    handle.onpointerdown = event => {
      if (!state || gesture || event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, layout: state.settings };
    };
    handle.onpointermove = event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = (event.clientX - gesture.x) * 100 / screen.clientWidth;
      const dy = (event.clientY - gesture.y) * 100 / screen.clientHeight;
      const { x, y, width, height } = gesture.layout;
      draft = normalize(resize
        ? { width: Math.min(width + dx, 100 - x), height: Math.min(height + dy, 100 - y) }
        : { x: x + dx, y: y + dy }, gesture.layout);
      paint();
    };
    const finish = event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const next = draft;
      gesture = undefined;
      draft = undefined;
      if (event.type === 'pointerup' && next) {
        const { x, y, width, height } = next;
        save({ x, y, width, height });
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
      const { x, y, width, height } = state.settings;
      save(resize ? { width: Math.min(width + dx, 100 - x), height: Math.min(height + dy, 100 - y) }
        : { x: x + dx, y: y + dy });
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
