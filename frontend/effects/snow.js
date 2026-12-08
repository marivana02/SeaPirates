/* ══════════════════════════════════════════════════════════════
   SeaPirates — Kış Konsepti & Kristal Kar Yağışı (effects/snow.js v2)
   - 3 derinlik katmanlı 60 FPS Canvas kar yağışı + dallı 6 kollu buz kristalleri
   - Zarif buzlu üst kenar parıltısı & kış atmosferi (oyun okunabilirliğini bozmaz)
   - Admin panelinde ve düşük grafik ayarında otomatik kapalıdır.
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var path = (window.location.pathname || '').toLowerCase();
  if (/\/admin\.html$/.test(path)) return;
  if (localStorage.getItem('sp_setting_graphics') === 'false') return;
  if (window.__spSnowStarted) return;
  window.__spSnowStarted = true;

  function injectWinterTheme() {
    if (document.getElementById('sp-winter-style')) return;
    var style = document.createElement('style');
    style.id = 'sp-winter-style';
    style.textContent = [
      '#sp-winter-snow {',
      '  position: fixed; inset: 0; width: 100%; height: 100%;',
      '  pointer-events: none; z-index: 8500;',
      '}',
      '#sp-winter-frost-top {',
      '  position: fixed; top: 0; left: 0; right: 0; height: 54px;',
      '  pointer-events: none; z-index: 8499;',
      '  background: linear-gradient(180deg, rgba(205, 238, 255, 0.28) 0%, rgba(155, 215, 248, 0.1) 48%, rgba(155, 215, 248, 0) 100%);',
      '}',
      '#sp-winter-frost-top::after {',
      '  content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;',
      '  background: linear-gradient(90deg, rgba(220,245,255,0.15), rgba(245,252,255,0.75), rgba(180,230,255,0.45), rgba(245,252,255,0.75), rgba(220,245,255,0.15));',
      '}',
      '.map-header, .top-bar, .board, .dashboard-panel {',
      '  box-shadow: inset 0 1.5px 0 rgba(215, 242, 255, 0.34), inset 0 6px 14px -8px rgba(175, 228, 255, 0.28) !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function startSnow() {
    if (!document.body || document.getElementById('sp-winter-snow')) return;
    injectWinterTheme();

    var frostTop = document.createElement('div');
    frostTop.id = 'sp-winter-frost-top';
    document.body.appendChild(frostTop);

    var canvas = document.createElement('canvas');
    canvas.id = 'sp-winter-snow';
    document.body.appendChild(canvas);

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    var flakes = [];
    var FLAKE_COUNT = window.innerWidth < 520 ? 52 : 76;

    function resize() {
      W = window.innerWidth || 390;
      H = window.innerHeight || 740;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function createFlake(randomY) {
      var depth = Math.random();
      var isCrystal = depth > 0.74;
      return {
        x: Math.random() * W,
        y: randomY ? Math.random() * H : (-14 - Math.random() * 34),
        r: isCrystal ? (3.8 + Math.random() * 2.8) : (1.1 + depth * 2.4),
        vy: 16 + depth * 36,
        vx: -5 + Math.random() * 14,
        swayAmp: 8 + depth * 20,
        swayFreq: 0.55 + Math.random() * 0.85,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpd: (Math.random() - 0.5) * 1.0,
        alpha: 0.34 + depth * 0.56,
        isCrystal: isCrystal
      };
    }

    // Dallı 6 kollu kar kristali
    function drawCrystal(x, y, r, rot, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.strokeStyle = 'rgba(235, 249, 255, ' + alpha.toFixed(2) + ')';
      ctx.lineWidth = 1;
      ctx.lineCap = 'round';
      for (var i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -r);
        // Küçük kristal dalları
        var bY = -r * 0.62;
        var bLen = r * 0.32;
        ctx.moveTo(0, bY);
        ctx.lineTo(-bLen * 0.7, bY - bLen * 0.6);
        ctx.moveTo(0, bY);
        ctx.lineTo(bLen * 0.7, bY - bLen * 0.6);
        ctx.stroke();
      }
      ctx.restore();
    }

    resize();
    for (var i = 0; i < FLAKE_COUNT; i++) {
      flakes.push(createFlake(true));
    }
    window.addEventListener('resize', resize);

    var lastTs = performance.now();
    var paused = false;

    document.addEventListener('visibilitychange', function () {
      paused = document.visibilityState === 'hidden';
      if (!paused) lastTs = performance.now();
    });

    function loop(now) {
      if (!paused) {
        var dt = Math.min(0.05, Math.max(0.001, (now - lastTs) * 0.001));
        lastTs = now;
        ctx.clearRect(0, 0, W, H);

        for (var i = 0; i < flakes.length; i++) {
          var f = flakes[i];
          f.phase += f.swayFreq * dt;
          f.y += f.vy * dt;
          f.x += (f.vx + Math.sin(f.phase) * f.swayAmp) * dt;
          f.rot += f.rotSpd * dt;

          if (f.y > H + 16) {
            flakes[i] = createFlake(false);
            continue;
          }
          if (f.x < -18) f.x = W + 14;
          else if (f.x > W + 18) f.x = -14;

          if (f.isCrystal) {
            drawCrystal(f.x, f.y, f.r, f.rot, f.alpha);
          } else {
            ctx.fillStyle = 'rgba(242, 250, 255, ' + f.alpha.toFixed(2) + ')';
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      requestAnimationFrame(loop);
    }

    requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startSnow);
  } else {
    startSnow();
  }
})();
