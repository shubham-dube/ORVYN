// Light or dark with the system, before anything paints (the tokens key their colours on data-phase).
(() => {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const set = () => (document.documentElement.dataset.phase = dark.matches ? 'night' : 'day');
  set();
  dark.addEventListener('change', set);
})();
