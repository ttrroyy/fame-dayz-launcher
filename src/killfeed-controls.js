function showKillfeedControls(document, labels, settings) {
  const root = document.documentElement;
  root.classList.add('fdzl-killfeed-reading');
  document.querySelector('[class*="Chat_messages__"]')?.focus({ preventScroll: true });

  const panel = document.createElement('section');
  panel.id = 'fdzl-killfeed-controls';
  panel.setAttribute('aria-label', labels.name);
  const pending = {};
  globalThis.fdzlKillfeedControls = {
    take() {
      const actions = { ...pending };
      for (const key of Object.keys(pending)) delete pending[key];
      return actions;
    },
    close() {
      panel.remove();
      root.classList.remove('fdzl-killfeed-reading');
      delete globalThis.fdzlKillfeedControls;
    },
  };

  function button(label, icon) {
    const element = document.createElement('button');
    element.type = 'button';
    element.title = label;
    element.setAttribute('aria-label', label);
    element.textContent = icon;
    return element;
  }

  const row = document.createElement('div');
  row.className = 'fdzl-killfeed-control-row';
  for (const key of ['move', 'resize']) {
    const handle = button(labels[key], key === 'move' ? '✥' : '⤡');
    handle.className = 'fdzl-killfeed-' + key + '-handle';
    let start;
    handle.onpointerdown = event => {
      if (event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      start = event;
    };
    handle.onpointercancel = () => { start = undefined; };
    handle.onpointerup = event => {
      if (!start || start.pointerId !== event.pointerId) return;
      pending[key] = { x: event.screenX - start.screenX, y: event.screenY - start.screenY };
      start = undefined;
    };
    handle.onkeydown = event => {
      const x = (event.key === 'ArrowRight' ? 1 : 0) - (event.key === 'ArrowLeft' ? 1 : 0);
      const y = (event.key === 'ArrowDown' ? 1 : 0) - (event.key === 'ArrowUp' ? 1 : 0);
      if (!x && !y) return;
      event.preventDefault();
      pending[key] = { x: (pending[key]?.x || 0) + 24 * x, y: (pending[key]?.y || 0) + 24 * y };
    };
    row.append(handle);
  }
  const hide = button(labels.hide, '×');
  hide.onclick = () => { pending.hide = true; };
  row.append(hide);

  for (const [key, min, max, step] of [['opacity', 0, 100, 1], ['textScale', 100, 180, 5]]) {
    const label = document.createElement('label');
    const text = document.createElement('span');
    text.textContent = labels[key];
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min, max, step, value: settings[key] });
    const value = document.createElement('output');
    input.oninput = () => { value.textContent = input.value + '%'; };
    input.onchange = () => { pending[key] = input.valueAsNumber; };
    input.oninput();
    label.append(text, value, input);
    panel.append(label);
  }
  panel.append(row);
  document.body.append(panel);
}

module.exports = showKillfeedControls;
