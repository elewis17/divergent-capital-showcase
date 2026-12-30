(() => {
  let theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  try {
    const stored=localStorage.getItem('dc-theme');
    if (stored==='light' || stored==='dark') theme=stored;
  } catch {}
  document.documentElement.dataset.theme=theme;
})();
