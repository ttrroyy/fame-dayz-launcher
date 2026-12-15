function showKillfeedControls(document, labels, settings) {
  const root = document.documentElement;
  root.classList.add('fdzl-killfeed-reading');
  document.querySelector('[class*="Chat_messages__"]')?.focus({ preventScroll: true });

  const panel = document.createElement('section');
  panel.id = 'fdzl-killfeed-controls';
  panel.setAttribute('aria-label', labels.name);
  const pending = {};
  const handles = [];
  let sequence = 0;
  let drag;
  globalThis.fdzlKillfeedControls = {
    take() {
      const actions = { ...pending, drag };
      for (const key of Object.keys(pending)) delete pending[key];
      return actions;
    },
    close() {
      panel.remove();
      handles.forEach(handle => handle.remove());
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

  function bindDrag(handle, edge) {
    let start;
    handle.onpointerdown = event => {
      if (event.button !== 0 || drag) return;
      handle.setPointerCapture(event.pointerId);
      start = event;
      drag = { id: ++sequence, edge, x: 0, y: 0 };
      event.preventDefault();
    };
    const update = (event, finished) => {
      if (!start || start.pointerId !== event.pointerId) return;
      drag = { ...drag, x: event.screenX - start.screenX, y: event.screenY - start.screenY };
      if (finished) {
        pending.finished = drag;
        start = undefined;
        drag = undefined;
      }
    };
    handle.onpointermove = event => update(event, false);
    handle.onpointerup = event => update(event, true);
    handle.onpointercancel = handle.onlostpointercapture = () => {
      if (!start) return;
      start = undefined;
      drag = undefined;
    };
  }
  for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const handle = document.createElement('span');
    handle.dataset.fdzlKillfeedEdge = edge;
    handle.setAttribute('aria-hidden', 'true');
    bindDrag(handle, edge);
    handles.push(handle);
    document.body.append(handle);
  }
  const move = button(labels.move, '✥');
  move.className = 'fdzl-killfeed-move-handle';
  bindDrag(move, 'move');
  move.onkeydown = event => {
    const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const y = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!x && !y) return;
    event.preventDefault();
    pending.move = { x: (pending.move?.x || 0) + 24 * x, y: (pending.move?.y || 0) + 24 * y };
  };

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
  panel.append(move);
  document.body.append(panel);
}

module.exports = showKillfeedControls;
