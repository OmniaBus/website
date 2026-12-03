// Colour scheme: follows the system unless the visitor picked one (stored in localStorage,
// no cookie). Loaded in <head> so the page never flashes the wrong scheme.
(function () {
  var KEY = 'omniabus-theme';
  var root = document.documentElement;
  try {
    var saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
  } catch (e) {}
  function current() {
    return root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.hidden = false;
    var sync = function () {
      btn.setAttribute('aria-pressed', String(current() === 'dark'));
    };
    sync();
    btn.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try {
        localStorage.setItem(KEY, next);
      } catch (e) {}
      sync();
    });
  });
})();
