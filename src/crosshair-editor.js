(() => {
  const { rasterSize: size, maxLayers, rasterSpans, svg } = FDZLCrosshair;
  const dialog = $('pixel-editor');
  const canvas = $('pixel-canvas');
  const context = canvas.getContext('2d');
  const open = $('crosshair-edit-shape');
  const list = $('pixel-layers');
  const tools = [...dialog.querySelectorAll('[data-pixel-tool]')];
  const widthInput = $('pixel-width');
  const widthLabels = { brush: 'pixelBrushSize', line: 'pixelLineSize', eraser: 'pixelEraserSize' };
  const widths = { brush: 1, line: 1, eraser: 1 };
  let layers, selected, history, future, historyTrimmed, stroke, initial;
  let tool = 'brush';
  let dragged, dropMarker;

  const blank = () => new ImageData(size, size);
  const hex = value => value.toString(16).padStart(2, '0');
  const rgba = ink => ink.match(/../gu).map(byte => parseInt(byte, 16));
  const copy = layer => ({ ...layer, image: new ImageData(layer.image.data.slice(), size, size) });
  function nextLayerNumber() {
    let number = 1;
    while (layers.some(layer => layer.number === number)) number++;
    return number;
  }

  function paint() {
    context.clearRect(0, 0, size, size);
    const backing = new OffscreenCanvas(size, size);
    const source = backing.getContext('2d');
    for (const layer of layers) {
      if (!layer.visible) continue;
      source.putImageData(layer.image, 0, 0);
      context.drawImage(backing, 0, 0);
    }
  }

  function refresh() {
    list.replaceChildren(...layers.map((layer, index) => {
      const row = document.createElement('div');
      const name = document.createElement('button');
      name.type = 'button';
      name.textContent = tr('pixelLayer', layer.number);
      name.setAttribute('aria-pressed', String(index === selected));
      name.onclick = () => { selected = index; refresh(); };
      name.draggable = layers.length > 1;
      name.ondragstart = event => {
        dragged = layer;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', name.textContent);
      };
      name.ondragend = () => { dragged = undefined; clearDropMarker(); };
      name.onkeydown = event => {
        if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const to = index + (event.key === 'ArrowUp' ? 1 : -1);
        if (moveLayer(layer, to)) list.querySelector('[aria-pressed="true"]').focus();
      };
      row.ondragover = event => {
        if (!dragged) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        clearDropMarker();
        if (dragged === layer) return;
        dropMarker = row;
        row.dataset.drop = dropSide(event, row);
      };
      row.ondrop = event => {
        if (!dragged) return;
        event.preventDefault();
        const layerToMove = dragged;
        dragged = undefined;
        clearDropMarker();
        if (layerToMove === layer) return;
        const boundary = index + Number(dropSide(event, row) === 'before');
        moveLayer(layerToMove, boundary - Number(layers.indexOf(layerToMove) < boundary));
      };
      const visible = document.createElement('input');
      visible.type = 'checkbox';
      visible.checked = layer.visible;
      visible.setAttribute('aria-label', tr('pixelLayerVisible', layer.number));
      visible.onchange = () => { remember(); layer.visible = visible.checked; paint(); };
      row.append(name, visible);
      return row;
    }).reverse());
    $('pixel-add').disabled = layers.length >= maxLayers;
    $('pixel-delete').disabled = layers.length === 1;
    $('pixel-undo').disabled = !history.length;
    $('pixel-redo').disabled = !future.length;
    for (const button of tools) button.setAttribute('aria-pressed', String(button.dataset.pixelTool === tool));
    paint();
  }

  function dropSide(event, row) {
    const { top, height } = row.getBoundingClientRect();
    return event.clientY < top + height / 2 ? 'before' : 'after';
  }

  function clearDropMarker() {
    if (dropMarker) delete dropMarker.dataset.drop;
    dropMarker = undefined;
  }

  function moveLayer(layer, to) {
    const from = layers.indexOf(layer);
    if (from === to || from < 0 || to < 0 || to >= layers.length) return false;
    remember();
    layers.splice(from, 1);
    layers.splice(to, 0, layer);
    selected = to;
    refresh();
    return true;
  }

  function remember() {
    history.push({ layers: layers.map(copy), selected });
    if (history.length > 24) {
      history.shift();
      historyTrimmed = true;
    }
    future = [];
    $('pixel-undo').disabled = false;
    $('pixel-redo').disabled = true;
  }

  function restore(from, to) {
    if (!from.length || stroke) return;
    to.push({ layers, selected });
    ({ layers, selected } = from.pop());
    refresh();
  }

  open.onclick = async () => {
    if (open.disabled) return;
    initial = { ...crosshairDesign };
    let first = blank();
    if (initial.imagePreset) {
      for (const [x, y, width, ink] of rasterSpans(initial)) {
        for (let i = 0; i < width; i++) first.data.set(rgba(ink), ((y + size / 2) * size + x + size / 2 + i) * 4);
      }
    } else if (!initial.layers) {
      const artwork = svg({ ...initial, opacity: 100 })
        .replace(/width="160" height="160" viewBox="[^"]+"/u, 'width="64" height="64" viewBox="-32 -32 64 64"');
      const url = URL.createObjectURL(new Blob([artwork], { type: 'image/svg+xml' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        context.clearRect(0, 0, size, size);
        context.drawImage(image, 0, 0);
        first = context.getImageData(0, 0, size, size);
      } finally { URL.revokeObjectURL(url); }
    }
    if (dialog.open) return;
    layers = initial.layers?.map(layer => ({
      image: new ImageData(Uint8ClampedArray.from(layer.pixels.match(/../gu), byte => parseInt(byte, 16)), size, size),
      visible: layer.visible,
      number: layer.number,
    })) ?? [{ image: first, visible: true }];
    for (const layer of layers) layer.number ??= nextLayerNumber();
    selected = layers.length - 1;
    history = [];
    future = [];
    historyTrimmed = false;
    stroke = null;
    refresh();
    dialog.showModal();
  };

  function syncToolWidth() {
    canvas.style.cursor = tool === 'move' ? 'move' : 'crosshair';
    $('pixel-size').hidden = tool === 'fill' || tool === 'move';
    if ($('pixel-size').hidden) return;
    const title = $('pixel-size-label');
    title.dataset.text = widthLabels[tool];
    title.textContent = tr(title.dataset.text);
    widthInput.value = widths[tool];
  }

  widthInput.oninput = () => {
    if (tool !== 'fill' && widthInput.validity.valid && Number.isFinite(widthInput.valueAsNumber)) {
      widths[tool] = widthInput.valueAsNumber;
    }
  };
  widthInput.onchange = syncToolWidth;

  for (const button of tools) button.onclick = () => {
    tool = button.dataset.pixelTool;
    syncToolWidth();
    refresh();
  };

  for (const eventName of ['selectstart', 'copy', 'cut']) {
    dialog.addEventListener(eventName, event => event.preventDefault());
  }
  $('pixel-add').onclick = () => {
    remember();
    selected = layers.push({ image: blank(), visible: true, number: nextLayerNumber() }) - 1;
    refresh();
  };
  $('pixel-delete').onclick = () => {
    remember();
    layers.splice(selected, 1);
    selected = Math.min(selected, layers.length - 1);
    refresh();
  };
  $('pixel-clear').onclick = () => { remember(); layers[selected].image = blank(); paint(); };
  $('pixel-undo').onclick = () => restore(history, future);
  $('pixel-redo').onclick = () => restore(future, history);
  $('pixel-apply').onclick = () => {
    if (history.length || historyTrimmed) {
      showCrosshairDesign({ ...initial, imagePreset: null, layers: layers.map(({ image, visible, number }) =>
        ({ pixels: Array.from(image.data, hex).join(''), visible, number })) });
    }
    dialog.close();
  };

  function coordinate(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top].map(value =>
      Math.max(0, Math.min(size - 1, Math.floor(value / rect.width * size))));
  }

  function line(from, to, draw) {
    const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]), 1);
    for (let i = 0; i <= steps; i++) {
      draw(Math.round(from[0] + (to[0] - from[0]) * i / steps),
        Math.round(from[1] + (to[1] - from[1]) * i / steps));
    }
  }

  function fill(pixels, [x, y], ink) {
    const start = (y * size + x) * 4;
    const target = pixels.slice(start, start + 4);
    if (ink.every((byte, i) => byte === target[i])) return;
    const queue = [[x, y]];
    while (queue.length) {
      const [column, row] = queue.pop();
      const index = (row * size + column) * 4;
      if (!target.every((byte, i) => byte === pixels[index + i])) continue;
      pixels.set(ink, index);
      if (column > 0) queue.push([column - 1, row]);
      if (column + 1 < size) queue.push([column + 1, row]);
      if (row > 0) queue.push([column, row - 1]);
      if (row + 1 < size) queue.push([column, row + 1]);
    }
  }

  canvas.onpointerdown = event => {
    if (stroke || event.button !== 0 || !layers[selected].visible) return;
    const origin = coordinate(event);
    const pixels = layers[selected].image.data;
    const ink = tool === 'eraser' ? [0, 0, 0, 0] : rgba($('pixel-color').value.slice(1) + 'ff');
    if (tool === 'move') {
      const images = layers.map(layer => layer.image.data.slice());
      const points = [];
      for (const image of images) {
        for (let i = 3; i < image.length; i += 4) {
          if (image[i]) points.push((i - 3) / 4);
        }
      }
      if (!points.length) return;
      remember();
      const xs = points.map(i => i % size);
      const ys = points.map(i => Math.floor(i / size));
      const minX = -Math.min(...xs), maxX = size - 1 - Math.max(...xs);
      const minY = -Math.min(...ys), maxY = size - 1 - Math.max(...ys);
      stroke = { pointer: event.pointerId, move: ([x, y]) => {
        const dx = Math.min(maxX, Math.max(minX, x - origin[0]));
        const dy = Math.min(maxY, Math.max(minY, y - origin[1]));
        layers.forEach((layer, index) => {
          const image = images[index];
          const target = layer.image.data;
          target.fill(0);
          for (let i = 0; i < image.length; i += 4) {
            if (image[i + 3]) target.set(image.subarray(i, i + 4), i + 4 * (dy * size + dx));
          }
        });
        paint();
      } };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    remember();
    if (tool === 'fill') {
      fill(pixels, origin, ink);
      paint();
      return;
    }
    const width = widths[tool];
    const half = Math.floor(width / 2);
    const draw = (x, y) => {
      for (let row = Math.max(0, y - half); row < Math.min(size, y - half + width); row++) {
        for (let col = Math.max(0, x - half); col < Math.min(size, x - half + width); col++) {
          pixels.set(ink, (row * size + col) * 4);
        }
      }
    };
    stroke = { origin, last: origin, draw, pixels, pointer: event.pointerId, before: tool === 'line' ? pixels.slice() : null };
    canvas.setPointerCapture(event.pointerId);
    draw(...origin);
    paint();
  };
  canvas.onpointermove = event => {
    if (stroke?.pointer !== event.pointerId) return;
    const next = coordinate(event);
    if (stroke.move) return stroke.move(next);
    if (stroke.before) stroke.pixels.set(stroke.before);
    line(stroke.before ? stroke.origin : stroke.last, next, stroke.draw);
    stroke.last = next;
    paint();
  };
  canvas.onpointerup = event => {
    if (stroke?.pointer !== event.pointerId) return;
    canvas.onpointermove(event);
    stroke = null;
  };
  canvas.onlostpointercapture = () => { stroke = null; };
})();
