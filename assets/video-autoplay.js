// Plays demo videos muted while they are on screen (every page except the home page, which has its own player).
// Controls stay visible, and a visitor who pauses, unmutes or prefers reduced motion keeps control.
(function () {
  var videos = document.querySelectorAll('video');
  if (!videos.length || !('IntersectionObserver' in window)) return;
  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var inView = new Set(), stopped = new Set();
  function allowed(video) { return inView.has(video) && !document.hidden && !motion.matches; }
  function update(video) {
    if (!video.muted) return; // the visitor is listening
    if (!allowed(video)) video.pause();
    else if (video.paused && !stopped.has(video)) video.play().catch(function () {}); // blocked: poster and controls remain
  }
  function updateAll() { videos.forEach(update); }
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) inView.add(entry.target); else inView.delete(entry.target);
      update(entry.target);
    });
  }, { threshold: 0.1 });
  videos.forEach(function (video) {
    video.defaultMuted = video.muted = true;
    // This script only pauses when playback is not allowed, so any other pause is the visitor's.
    video.addEventListener('pause', function () { if (allowed(video)) stopped.add(video); });
    video.addEventListener('play', function () { stopped.delete(video); });
    observer.observe(video);
  });
  document.addEventListener('visibilitychange', updateAll);
  motion.addEventListener('change', updateAll);
})();
