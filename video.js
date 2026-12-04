// 4 Dec 2026: "Watch how it works" video in a popup. The video only downloads when tapped
// and is never stored offline (sw.js leaves /assets/videos/ alone).
(function () {
  var btn = document.getElementById('howVideoBtn'), pop = document.getElementById('videoPop'),
      player = document.getElementById('videoPlayer'), close = document.getElementById('videoClose');
  if (!btn || !pop || !player || !close) return;
  // Hide the button until the video file is actually on the site.
  btn.hidden = true;
  fetch('/assets/videos/how-it-works.mp4', { method: 'HEAD', cache: 'no-store' })
    .then(function (r) { if (r.ok && /video/.test(r.headers.get('content-type') || '')) btn.hidden = false; })
    .catch(function () {});
  function open() {
    if (!player.getAttribute('src')) player.src = '/assets/videos/how-it-works.mp4';
    pop.hidden = false; close.focus();
    var p = player.play(); if (p && p.catch) p.catch(function () {});
  }
  function shut() { player.pause(); pop.hidden = true; btn.focus(); }
  btn.addEventListener('click', open);
  close.addEventListener('click', shut);
  pop.addEventListener('click', function (e) { if (e.target === pop) shut(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !pop.hidden) shut(); });
})();
