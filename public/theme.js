(() => {
  let saved;
  try { saved = localStorage.getItem('draftlatch-theme'); } catch {}
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  const dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  const color = document.querySelector('meta[name="theme-color"]');
  if (color) color.content = dark ? color.dataset.dark : color.dataset.light;
})();
