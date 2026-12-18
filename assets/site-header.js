// Hamburger menu for the shared header, plus the Play Store link on Android.
(function () {
  var btn = document.getElementById('hamburger'), menu = document.getElementById('ham-menu');
  if (!btn || !menu) return;
  var wrap = btn.parentNode;
  function set(open) { menu.classList.toggle('open', open); btn.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); }
  btn.addEventListener('click', function (e) { e.stopPropagation(); set(!menu.classList.contains('open')); });
  document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && menu.classList.contains('open')) { set(false); btn.focus(); } });
  if (/Android/i.test(navigator.userAgent)) {
    document.querySelectorAll('a[data-android]').forEach(function (a) { if (a.dataset.android) a.href = a.dataset.android; });
  }
})();
