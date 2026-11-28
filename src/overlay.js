window.fdzlOverlay.onDesign(design => {
  document.body.innerHTML = design?.mode === 'overlay' ? FDZLCrosshair.svg(design) : '';
});
