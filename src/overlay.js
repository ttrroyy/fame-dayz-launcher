let design;
try { design = JSON.parse(new URLSearchParams(location.search).get('design')); } catch {}
document.body.innerHTML = FDZLCrosshair.svg(design);
