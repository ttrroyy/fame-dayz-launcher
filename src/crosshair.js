(() => {
  const presets = {
    classic: { shape: 'cross', size: 10, gap: 4, thickness: 2, stretch: 100, color: '#f5f5f5', opacity: 100, outline: true },
    dot: { shape: 'dot', size: 4, gap: 0, thickness: 2, stretch: 100, color: '#f5f5f5', opacity: 100, outline: true },
    circle: { shape: 'circle', size: 8, gap: 0, thickness: 2, stretch: 100, color: '#b7f34d', opacity: 100, outline: true },
    dayz: { shape: 'cross', size: 2, gap: 1, thickness: 2, stretch: 165, color: '#f5f5f5', opacity: 100, outline: false },
  };
  const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

  function normalize(value) {
    const fallback = presets.classic;
    return {
      shape: ['cross', 'dot', 'circle'].includes(value?.shape) ? value.shape : fallback.shape,
      size: number(value?.size, 2, 22, fallback.size),
      gap: number(value?.gap, 0, 14, fallback.gap),
      thickness: number(value?.thickness, 1, 6, fallback.thickness),
      stretch: number(value?.stretch, 60, 165, fallback.stretch),
      color: typeof value?.color === 'string' && /^#[\da-f]{6}$/iu.test(value.color) ? value.color : fallback.color,
      opacity: number(value?.opacity, 10, 100, fallback.opacity),
      outline: value?.outline !== false,
      mode: ['overlay', 'reshade', 'dll'].includes(value?.mode) ? value.mode : 'overlay',
    };
  }

  function svg(value) {
    const { shape, size, gap, thickness, stretch, color, opacity, outline } = normalize(value);
    const reach = gap + size;
    const width = stretch / 100;
    const geometry = shape === 'cross' ?
      `<path d="M${-reach * width} 0H${-gap * width} M${gap * width} 0H${reach * width} M0 ${-reach}V${-gap} M0 ${gap}V${reach}"/>` :
      `<circle r="${shape === 'dot' ? size / 2 : size}"/>`;
    const layer = (ink, weight) => `<g fill="${shape === 'dot' ? ink : 'none'}" stroke="${ink}" stroke-width="${weight}">${geometry}</g>`;
    const transform = shape === 'cross' ? '' : ` transform="scale(${width} 1)"`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-64 -64 128 128" aria-hidden="true"><g opacity="${opacity / 100}"${transform}>${outline ? layer('#080808', thickness + 2) : ''}${layer(color, thickness)}</g></svg>`;
  }

  function fromStored(value) {
    const design = normalize(value);
    const { mode, ...rest } = design;
    const oldPreset = { ...presets.dayz, size: 3, gap: 2, stretch: 140 };
    const result = JSON.stringify(rest) === JSON.stringify(oldPreset) ? { ...presets.dayz } : rest;
    return { ...result, mode };
  }

  const api = { presets, normalize, fromStored, svg };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.FDZLCrosshair = api;
})();
