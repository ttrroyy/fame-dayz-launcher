(() => {
  const viewport = 160;
  const presets = {
    classic: { shape: 'cross', size: 10, gap: 4, thickness: 2 },
    dot: { shape: 'dot', size: 6 },
    circle: { shape: 'circle', size: 16, color: '#b7f34d' },
    dayz: { shape: 'cross', size: 2, horizontalSize: 3.25, gap: 1, horizontalGap: 1.75, outline: false },
  };
  const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const color = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/iu.test(value) ? value : fallback;

  function normalize(value) {
    const shape = ['cross', 'dot', 'circle'].includes(value?.shape) ? value.shape : 'cross';
    const legacy = Number.isFinite(value?.stretch);
    const width = number(value?.stretch, 60, 165, 100) / 100;
    const thickness = number(value?.thickness, 0.25, 6, 2);
    let size = number(value?.size, 0.25, 44, presets.classic.size);
    if (legacy && shape === 'dot') size += thickness;
    if (legacy && shape === 'circle') size *= 2;
    size = Math.min(44, size);
    const gap = number(value?.gap, 0, 14, presets.classic.gap);
    const quarter = value => Math.round(value * 4) / 4;
    const horizontalSize = number(value?.horizontalSize, 0.25, 44, Math.min(44, quarter(size * width)));
    const horizontalGap = number(value?.horizontalGap, 0, 24, Math.min(24, quarter(gap * width)));
    const linkAxes = typeof value?.linkAxes === 'boolean' ? value.linkAxes : horizontalSize === size && horizontalGap === gap;
    return {
      shape, size, gap, thickness, linkAxes,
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
      const stroke = `fill="none" stroke="${ink}" stroke-width="${d.thickness + extra * 2}"`;
      if (d.shape === 'circle') return `<circle r="${d.size / 2}" ${stroke}/>`;
      const path = arms ? `<path d="${arms}" ${stroke} stroke-linecap="${round ? 'round' : 'butt'}"/>` : '';
      return path + (d.centerDot > 0 ? dot(d.centerDot / 2) : '');
    };
    const transform = d.shape === 'cross' && d.rotation ? ` transform="rotate(${d.rotation})"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewport}" height="${viewport}" viewBox="${-viewport / 2} ${-viewport / 2} ${viewport} ${viewport}" aria-hidden="true"><g opacity="${d.opacity / 100}"${transform}>${d.outline ? layer(d.outlineColor, d.outlineWidth) : ''}${layer(d.color, 0)}</g></svg>`;
  }

  function fromStored(value) {
    const oldPreset = { shape: 'cross', size: 3, gap: 2, thickness: 2, stretch: 140,
      color: '#f5f5f5', opacity: 100, outline: false };
    return normalize(value && Object.keys(oldPreset).every(key => value[key] === oldPreset[key]) ?
      { ...presets.dayz, mode: value.mode } : value);
  }

  function legacyGeometry(design) {
    const { shape, size, thickness, horizontalSize } = design;
    return { ...design,
      size: shape === 'circle' ? size / 2 : shape === 'dot' ? Math.max(.25, size - thickness) : size,
      stretch: shape === 'cross' ? horizontalSize / size * 100 : 100,
    };
  }

  function availableDesign(design, reshadeFix) {
    if (design.mode === 'overlay') return design;
    const mode = reshadeFix ? 'reshade' : 'dll';
    return design.mode === mode ? design : { ...design, mode };
  }

  const api = { viewport, presets, normalize, fromStored, svg, legacyGeometry, availableDesign };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.FDZLCrosshair = api;
})();
