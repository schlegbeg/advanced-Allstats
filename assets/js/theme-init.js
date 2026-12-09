(() => {
  const root = document.documentElement;
  const defaultTheme = root.dataset.themeDefault === 'system'
    && window.matchMedia
    && window.matchMedia('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
  let theme = defaultTheme;

  try {
    const savedTheme = window.localStorage.getItem('allstats-theme');
    if (savedTheme === 'light' || savedTheme === 'dark') theme = savedTheme;
  } catch {
    // Keep the page default when browser storage is unavailable.
  }

  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'dark');
})();
