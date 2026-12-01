(() => {
  let saved;
  try { saved = localStorage.getItem('draftlatch-theme'); } catch {}
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  const dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#131914' : '#eff0ed');
})();
