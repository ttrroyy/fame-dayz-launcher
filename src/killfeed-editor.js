(() => {
  const { bounds, channelLink, normalize, shortcut } = KillfeedLayout;
  const screen = $('killfeed-screen');
  const box = $('killfeed-box');
  const preview = $('killfeed-preview');
  const shortcutInput = $('killfeed-shortcut');
  const clearShortcut = $('killfeed-clear-shortcut');
  const mode = $('killfeed-mode');
  const opacity = $('killfeed-opacity');
  const textScale = $('killfeed-text-scale');
  const link = $('killfeed-link');
  const saveLink = $('killfeed-save-link');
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
  let bindingShortcut = false;

  const meter = document.createElement('div');
  meter.className = 'killfeed-measure';
  meter.setAttribute('aria-hidden', 'true');
  const measuredPreview = preview.cloneNode(true);
  measuredPreview.removeAttribute('id');
  const measuredList = measuredPreview.querySelector('ul');
  measuredList.removeAttribute('id');
  const measuredRow = measuredList.firstElementChild;
  meter.append(measuredPreview);
  screen.append(meter);
  const avatar = preview.querySelector('.fdzl-killfeed-avatar');
  const defaultAvatar = avatar.getAttribute('src');
  avatar.onerror = () => {
    if (avatar.getAttribute('src') !== defaultAvatar) avatar.src = defaultAvatar;
  };

  function statuses() {
    const channel = state?.channelName;
    const disconnected = state?.settings.streamkitDisconnected;
    const status = error || (disconnected && 'killfeedStreamkitDisconnected') ||
      (state?.loadError && 'killfeedLoadError') || (channel && 'killfeedConnected') ||
      (state?.settings.url && (state.settings.enabled ? 'killfeedWaiting' : 'killfeedSaved'));
    const action = channel ? 'killfeedDisconnectStreamKit' : 'killfeedConnectDiscord';
    const setup = $('killfeed-streamkit');
    setup.dataset.text = action;
    setup.textContent = tr(action);
    $('killfeed-connect-hint').hidden = Boolean(channel);
    $('killfeed-status').textContent = status ? tr(status, channel) : '';
    const shortcutStatus = settingsError || (state?.shortcutBusy && 'killfeedShortcutBusy');
    $('killfeed-settings-status').textContent = shortcutStatus ? tr(shortcutStatus) : '';
    const binding = state?.settings.shortcut;
    const shortcutLabel = bindingShortcut ? 'pressHotkey' : binding ? 'killfeedAssignedShortcut' : 'killfeedAssignShortcut';
    shortcutInput.textContent = tr(shortcutLabel, binding?.replace('Super', 'Win'));
  }

  function paint() {
    if (!state) return;
    const { x, y, width, height, opacity: alpha, textScale: size } = draft || state.settings;
    for (const element of [preview, measuredPreview]) {
      element.style.setProperty('--fdzl-opacity', alpha / 100);
      element.style.setProperty('--fdzl-text-scale', size / 100);
    }
    const display = state.gameDisplay || window.screen;
    screen.style.aspectRatio = display.width + ' / ' + display.height;
    const scale = screen.clientWidth / display.width;
    if (scale > 0) {
      const frame = bounds({ x, y, width, height }, { x: 0, y: 0, width: display.width, height: display.height });
      Object.assign(box.style, { left: frame.x * scale + 'px', top: frame.y * scale + 'px',
        width: frame.width * scale + 'px', height: frame.height * scale + 'px' });
      measuredPreview.style.setProperty('--fdzl-preview-width', frame.width + 'px');
      measuredPreview.style.setProperty('--fdzl-preview-height', frame.height + 'px');
      const listStyle = getComputedStyle(measuredList);
      const available = measuredList.clientHeight - parseFloat(listStyle.paddingTop) - parseFloat(listStyle.paddingBottom);
      const margin = parseFloat(getComputedStyle(measuredRow).marginBottom);
      const rowHeight = measuredRow.getBoundingClientRect().height + margin;
      const count = rowHeight > 0 ? Math.max(0, Math.floor((available + margin) / rowHeight)) : 0;
      $('killfeed-capacity').textContent = tr('killfeedCapacity', count, display.width, display.height);
    }
    $('killfeed-opacity-value').textContent = alpha + '%';
    $('killfeed-text-scale-value').textContent = size + '%';
    opacity.value = alpha;
    textScale.value = size;
    const values = { x, y, width, height };
    for (const control of coordinates) control.value = values[control.name];
  }

  function update(value) {
    const first = !state;
    const last = state?.settings;
    const lastDisplay = state?.gameDisplay;
    if (state?.channelAvatar !== value.channelAvatar) avatar.src = value.channelAvatar || defaultAvatar;
    state = value;
    if (first) for (const input of [...coordinates, ...handles, ...toggles, opacity, textScale, link, shortcutInput, mode]) input.disabled = false;
    mode.value = value.settings.mode;
    $('killfeed-window-hint').hidden = mode.value === 'gamebar';
    $('killfeed-gamebar-controls').hidden = mode.value !== 'gamebar';
    $('killfeed-shortcut-hint').hidden = mode.value === 'gamebar';
    $('killfeed-gamebar-shortcut-hint').hidden = mode.value !== 'gamebar';
    clearShortcut.disabled = !value.settings.shortcut;
    for (const toggle of toggles) toggle.checked = value.settings.enabled;
    if (!editingLink && last?.url !== value.settings.url) link.value = channelLink(value.settings.url);
    saveLink.disabled = !link.value.trim();
    clearLink.disabled = !value.settings.url;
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
  link.oninput = () => {
    editingLink = true;
    saveLink.disabled = !link.value.trim();
  };
  $('killfeed-source').onsubmit = async event => {
    event.preventDefault();
    const url = link.value.trim();
    if (url && await save({ url })) {
      editingLink = false;
      link.value = channelLink(state.settings.url);
    }
  };
  clearLink.onclick = async () => {
    if (await save({ url: '' })) {
      editingLink = false;
      link.value = '';
      saveLink.disabled = true;
    }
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

  new ResizeObserver(paint).observe(screen);
  new MutationObserver(() => { statuses(); paint(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  api.onKillfeedState(update);
  api.killfeedState().then(update).catch(() => {
    error = 'killfeedStorageError';
    statuses();
  });
})();
