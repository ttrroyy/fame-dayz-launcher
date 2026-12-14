const KillfeedLayout = (() => {
  const origin = 'https://streamkit.discord.com';
  const gameBarWidth = 440;
  const defaults = { x: 2, y: 7, width: 30, baseWidth: 30, height: 24, opacity: 85, textScale: 120,
    enabled: false, url: '', shortcut: '', streamkitDisconnected: false, streamkitLinked: false, mode: 'window' };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));
  const edges = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

  function widgetUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return '';
    try {
      const url = new URL(value.trim());
      if (url.origin === origin && !url.username && !url.password &&
          /^\/overlay\/chat\/\d{17,20}\/\d{17,20}\/?$/u.test(url.pathname)) {
        return origin + url.pathname.replace(/\/$/u, '');
      }
    } catch {}
    return '';
  }

  function sourceUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return '';
    try {
      const url = new URL(value.trim());
      if (['https://discord.com', 'https://discordapp.com'].includes(url.origin) && !url.username && !url.password) {
        const channel = /^\/channels\/(\d{17,20}\/\d{17,20})(?:\/\d{17,20})?\/?$/u.exec(url.pathname);
        if (channel) return origin + '/overlay/chat/' + channel[1];
      }
    } catch {}
    return widgetUrl(value);
  }

  function channelLink(value) {
    const url = widgetUrl(value);
    return url && 'https://discord.com/channels/' + url.slice((origin + '/overlay/chat/').length);
  }

  function shortcut(value) {
    if (typeof value !== 'string' || value.length > 36) return '';
    const parts = value.split('+');
    const key = parts.pop();
    const modifiers = ['Ctrl', 'Alt', 'Shift', 'Super'].filter(modifier => parts.includes(modifier));
    if (modifiers.length !== parts.length || !/^(?:F(?:[1-9]|1\d|2[0-4])|[A-Z0-9]|Home|End|Insert|Delete|PageUp|PageDown|Backspace|Enter|Space|Up|Down|Left|Right|Pause)$/u.test(key)) return '';
    if (!modifiers.length && /^[A-Z0-9]$/u.test(key)) return '';
    return [...modifiers, key].join('+');
  }

  function changeLinked(value, previous) {
    if (value.streamkitDisconnected === true) return false;
    return typeof value.streamkitLinked === 'boolean' ? value.streamkitLinked : Boolean(previous.streamkitLinked);
  }

  function normalize(value = {}, previous = defaults) {
    const number = key => Number.isFinite(value[key]) ? value[key] : previous[key];
    const width = clamp(number('width'), 15, 100);
    const height = clamp(number('height'), 10, 100);
    return {
      x: clamp(number('x'), 0, 100 - width),
      y: clamp(number('y'), 0, 100 - height),
      width,
      baseWidth: clamp(number('baseWidth'), 15, 100),
      height,
      opacity: clamp(number('opacity'), 0, 100),
      textScale: clamp(number('textScale'), 100, 180),
      enabled: typeof value.enabled === 'boolean' ? value.enabled : previous.enabled,
      url: typeof value.url === 'string' ? sourceUrl(value.url) : previous.url,
      shortcut: typeof value.shortcut === 'string' ? shortcut(value.shortcut) : previous.shortcut,
      streamkitLinked: changeLinked(value, previous),
      streamkitDisconnected: typeof value.streamkitDisconnected === 'boolean'
        ? value.streamkitDisconnected : previous.streamkitDisconnected,
      mode: ['window', 'dll', 'gamebar'].includes(value.mode) ? value.mode : previous.mode,
    };
  }

  function bounds(layout, display) {
    return {
      x: display.x + Math.round(display.width * layout.x / 100),
      y: display.y + Math.round(display.height * layout.y / 100),
      width: Math.round(display.width * (layout.x + layout.width) / 100) - Math.round(display.width * layout.x / 100),
      height: Math.round(display.height * (layout.y + layout.height) / 100) - Math.round(display.height * layout.y / 100),
    };
  }

  function dragChanges(edge, dx, dy, layout) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return {};
    if (edge === 'move') return { x: layout.x + dx, y: layout.y + dy };
    if (!edges.includes(edge)) return {};
    const right = layout.x + layout.width;
    const bottom = layout.y + layout.height;
    const x = edge.includes('w') ? clamp(layout.x + dx, 0, right - 15) : layout.x;
    const y = edge.includes('n') ? clamp(layout.y + dy, 0, bottom - 10) : layout.y;
    return { x, y,
      width: (edge.includes('e') ? clamp(right + dx, x + 15, 100) : right) - x,
      height: (edge.includes('s') ? clamp(bottom + dy, y + 10, 100) : bottom) - y,
    };
  }

  function overlayChanges(actions, layout, display) {
    const change = {};
    for (const key of ['opacity', 'textScale']) {
      if (Number.isFinite(actions?.[key])) change[key] = actions[key];
    }
    if (actions?.move) Object.assign(change,
      dragChanges('move', actions.move.x * 100 / display.width, actions.move.y * 100 / display.height, layout));
    return change;
  }

  function alignLatestMessages(list) {
    // Preserve the channel's hard line breaks. Only compress rows that still
    // overflow after long names have wrapped, including the editor samples.
    const bodies = list.querySelectorAll?.('[class*="Chat_messageText__"]') || [];
    const scales = Array.from(bodies, body => body.clientWidth && body.scrollWidth > body.clientWidth + 1
      ? 'scaleX(' + body.clientWidth / body.scrollWidth + ')' : '');
    bodies.forEach((body, index) => {
      if (body.style.transform !== scales[index]) body.style.transform = scales[index];
    });
    list.style.removeProperty('--fdzl-tail-padding');
    let top = 0;
    const limit = list.scrollHeight - list.clientHeight;
    if (limit > 0) {
      const rows = [...list.children].filter(row => row.offsetHeight);
      const latest = rows.at(-1);
      if (latest) {
        const firstFull = latest.offsetTop + latest.offsetHeight - list.clientHeight;
        top = (rows.find(row => row.offsetTop >= firstFull) || latest).offsetTop;
        list.style.setProperty('--fdzl-tail-padding', Math.max(0, top - limit) + 'px');
      }
    }
    list.scrollTop = top;
    return list.scrollTop;
  }

  return { origin, defaults, edges, gameBarWidth, widgetUrl, sourceUrl, channelLink, shortcut, normalize, bounds, dragChanges, overlayChanges,
    alignLatestMessages };
})();

if (typeof module !== 'undefined') module.exports = KillfeedLayout;
