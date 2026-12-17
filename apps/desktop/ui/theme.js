// Light or dark from Windows (ADR-0020): the tokens switch on data-phase (day = light, night = dark). No animation.
(() => {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const phase = () => document.documentElement.setAttribute('data-phase', dark.matches ? 'night' : 'day');
  phase();
  dark.addEventListener('change', phase);
})();
