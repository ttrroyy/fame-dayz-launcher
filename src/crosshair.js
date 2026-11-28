(() => {
  const viewport = 160;
  const imageRows = typeof module === 'object' && module.exports ? require('./crosshair-images') : globalThis.FDZLImagePresets;
  const rasterSize = 64;
  const maxLayers = 8;
  const presets = {
    classic: { shape: 'cross', size: 4, gap: 0, thickness: 2.25, outlineWidth: 0.25 },
    dot: { shape: 'dot', size: 2.75, outlineWidth: 0.25 },
    circle: { shape: 'circle', size: 6.75, thickness: 1.25, outlineWidth: 1, color: '#ffffff' },
    dayz: { shape: 'cross', size: 2, horizontalSize: 3, gap: 1, horizontalGap: 2, outline: false },
    'chevron-big': { shape: 'chevron', size: 18, chevronHeight: 9, thickness: 2 },
    'chevron-medium': { shape: 'chevron', size: 12, chevronHeight: 6, thickness: 1.5 },
    'chevron-small': { shape: 'chevron', size: 5, chevronHeight: 2, thickness: 1 },
    'workshop-cross': { shape: 'cross', size: 2, gap: 1, horizontalSize: 3, horizontalGap: 2 },
    'tiny-cross': { shape: 'cross', size: 3, gap: 0, thickness: 2 },
    'tiny-cross-1': { shape: 'cross', size: 2.5, gap: 0, thickness: 1 },
  };
  for (const name of Object.keys(imageRows)) {
    presets[name] = { shape: 'cross', ...presets[name], imagePreset: name, color: '#ffffff', outline: false };
  }
  const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const color = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/iu.test(value) ? value : fallback;

  function normalize(value) {
    const shape = ['cross', 'dot', 'circle', 'chevron'].includes(value?.shape) ? value.shape : 'cross';
    const name = ['workshop-cross-1', 'workshop-cross-2'].includes(value?.imagePreset) ? 'workshop-cross' : value?.imagePreset;
    const imagePreset = typeof name === 'string' && Object.hasOwn(imageRows, name) &&
      presets[name].shape === shape ? name : null;
    const legacy = Number.isFinite(value?.stretch);
    const width = number(value?.stretch, 60, 165, 100) / 100;
    const thickness = number(value?.thickness, 0.25, 6, 2);
    let size = number(value?.size, 0.25, 44, 10);
    if (legacy && shape === 'dot') size += thickness;
    if (legacy && shape === 'circle') size *= 2;
    size = Math.min(44, size);
    const gap = number(value?.gap, 0, 14, 4);
    const quarter = value => Math.round(value * 4) / 4;
    const horizontalSize = number(value?.horizontalSize, 0.25, 44, Math.min(44, quarter(size * width)));
    const horizontalGap = number(value?.horizontalGap, 0, 24, Math.min(24, quarter(gap * width)));
    const linkAxes = typeof value?.linkAxes === 'boolean' ? value.linkAxes : horizontalSize === size && horizontalGap === gap;
    const layers = Array.isArray(value?.layers) ? value.layers.slice(0, maxLayers).flatMap(layer =>
      typeof layer?.pixels === 'string' && layer.pixels.length === rasterSize ** 2 * 8 && /^[0-9a-f]+$/u.test(layer.pixels) ?
        [{ pixels: layer.pixels, visible: layer.visible !== false,
          ...(Number.isSafeInteger(layer.number) && layer.number > 0 ? { number: layer.number } : {}) }] : []) : [];
    return {
      shape, size, gap, thickness, linkAxes, imagePreset,
      ...(layers.length ? { layers } : {}),
      chevronHeight: number(value?.chevronHeight, 0.25, 30, 4),
      horizontalSize: linkAxes ? size : horizontalSize,
      horizontalGap: linkAxes ? gap : horizontalGap,
      rotation: number(value?.rotation, -180, 180, 0),
      centerDot: number(value?.centerDot, 0, 24, 0),
      armTop: value?.armTop !== false, armBottom: value?.armBottom !== false,
      armLeft: value?.armLeft !== false, armRight: value?.armRight !== false,
      cap: ['flat', 'round'].includes(value?.cap) ? value.cap : 'auto',
      color: color(value?.color, '#f5f5f5'),
      opacity: number(value?.opacity, 10, 100, 100),
      outline: value?.outline !== false,
      mode: ['overlay', 'reshade', 'dll'].includes(value?.mode) ? value.mode : 'overlay',
      outlineWidth: number(value?.outlineWidth, 0.25, 4, Math.max(0.25, quarter(Math.min(1, thickness / 2)))),
      outlineColor: color(value?.outlineColor, '#080808'),
    };
  }

  function pixelSpans(name) {
    return name && Object.hasOwn(imageRows, name) ? imageRows[name] : [];
  }

  function rasterSpans(design) {
    if (!design.layers) return pixelSpans(design.imagePreset);
    const spans = [];
    const layers = design.layers.filter(layer => layer.visible);
    for (let y = 0; y < rasterSize; y++) {
      let previous = '';
      for (let x = 0; x < rasterSize; x++) {
        const index = (y * rasterSize + x) * 8;
        let alpha = 0;
        let rgb = [0, 0, 0];
        for (const layer of layers) {
          const pixel = layer.pixels.slice(index, index + 8);
          const a = parseInt(pixel.slice(6), 16) / 255;
          if (!a) continue;
          rgb = rgb.map((channel, i) => a * parseInt(pixel.slice(i * 2, i * 2 + 2), 16) + channel * (1 - a));
          alpha = a + alpha * (1 - a);
        }
        const ink = alpha ? [...rgb.map(channel => Math.round(channel / alpha)), Math.round(alpha * 255)]
          .map(channel => channel.toString(16).padStart(2, '0')).join('') : '';
        if (ink && ink === previous) spans.at(-1)[2]++;
        else if (ink) spans.push([x - rasterSize / 2, y - rasterSize / 2, 1, ink]);
        previous = ink;
      }
    }
    return spans;
  }

  function svg(value) {
    const d = normalize(value);
    const reachX = d.horizontalGap + d.horizontalSize;
    const reachY = d.gap + d.size;
    const arms = [
      d.armLeft && `M${-reachX} 0H${-d.horizontalGap}`,
      d.armRight && `M${d.horizontalGap} 0H${reachX}`,
      d.armTop && `M0 ${-reachY}V${-d.gap}`,
      d.armBottom && `M0 ${d.gap}V${reachY}`,
    ].filter(Boolean).join(' ');
    const round = d.cap === 'round' ||
      (d.cap === 'auto' && d.thickness <= 0.75 && Math.min(d.gap, d.horizontalGap) >= d.thickness);
    const layer = (ink, extra) => {
      const dot = radius => `<circle r="${radius + extra}" fill="${ink}"/>`;
      if (d.shape === 'dot') return dot(d.size / 2);
      const thickness = d.shape === 'cross' ? Math.max(1, d.thickness) : d.thickness;
      const stroke = `fill="none" stroke="${ink}" stroke-width="${thickness + extra * 2}"`;
      if (d.shape === 'circle') return `<circle r="${d.size / 2}" ${stroke}/>`;
      if (d.shape === 'chevron') return `<path d="M${-d.size / 2} ${d.chevronHeight} L0 0 L${d.size / 2} ${d.chevronHeight}" ${stroke} stroke-linejoin="round"/>`;
      const path = arms ? `<path d="${arms}" ${stroke} stroke-linecap="${round ? 'round' : 'butt'}"/>` : '';
      return path + (d.centerDot > 0 ? dot(d.centerDot / 2) : '');
    };
    const transform = d.shape !== 'cross' || d.imagePreset || d.layers ? '' : d.rotation ?
      ` transform="rotate(${d.rotation})"` : d.thickness <= 1 ? ' transform="translate(0.5 0.5)"' : '';
    let drawing;
    if (d.imagePreset || d.layers) {
      const rectangles = rasterSpans(d).map(([x, y, width, ink]) =>
        `<rect x="${x}" y="${y}" width="${width}" height="1" fill="#${ink.slice(0, 6)}" fill-opacity="${parseInt(ink.slice(6), 16) / 255}"/>`);
      drawing = `<g shape-rendering="crispEdges">${rectangles.join('')}</g>`;
    } else {
      drawing = (d.outline ? layer(d.outlineColor, d.outlineWidth) : '') + layer(d.color, 0);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewport}" height="${viewport}" viewBox="${-viewport / 2} ${-viewport / 2} ${viewport} ${viewport}" aria-hidden="true"><g opacity="${d.opacity / 100}"${transform}>${drawing}</g></svg>`;
  }

  function fromStored(value) {
    const oldPreset = { shape: 'cross', size: 3, gap: 2, thickness: 2, stretch: 140,
      color: '#f5f5f5', opacity: 100, outline: false };
    const current = normalize(value);
    const previous = normalize({ ...presets.dayz, horizontalSize: 3.25, horizontalGap: 1.75, mode: current.mode });
    return value && (Object.keys(oldPreset).every(key => value[key] === oldPreset[key]) ||
      Object.keys(previous).every(key => current[key] === previous[key])) ?
      normalize({ ...presets.dayz, mode: current.mode }) : current;
  }

  function legacyGeometry(design) {
    const { shape, size, thickness, horizontalSize } = design;
    return { ...design,
      size: shape === 'circle' ? size / 2 : shape === 'dot' ? Math.max(.25, size - thickness) : size,
      stretch: shape === 'cross' ? horizontalSize / size * 100 : 100,
    };
  }

  function requiresOverlayOrReshade(design) {
    return design.shape === 'chevron' || Boolean(design.imagePreset || design.layers);
  }

  function availableDesign(design, reshadeFix) {
    if (design.mode === 'overlay') return design;
    const mode = reshadeFix ? 'reshade' : requiresOverlayOrReshade(design) ? 'overlay' : 'dll';
    return design.mode === mode ? design : { ...design, mode };
  }

  const api = { viewport, rasterSize, maxLayers, presets, normalize, fromStored, svg, legacyGeometry, availableDesign, requiresOverlayOrReshade, pixelSpans, rasterSpans };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.FDZLCrosshair = api;
})();
