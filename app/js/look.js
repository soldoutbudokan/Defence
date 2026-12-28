// Runs before the first paint, so a dark choice never flashes light.
// (A plain script: the page's policy allows no inline ones.)
try {
  const look = localStorage.getItem('defence:look');
  if (look === 'dark' || look === 'auto') document.documentElement.dataset.look = look;
} catch { /* storage is off: light */ }
