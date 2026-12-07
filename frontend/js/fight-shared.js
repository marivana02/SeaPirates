    /* ══════════════════════════════════════════════
        v12 — showPage awaits _playerDataPromise
    ══════════════════════════════════════════════ */
    const audioPool = {};
    const _lastSoundTime = {};

    function getAudio(src, vol) {
      if (!audioPool[src]) audioPool[src] = [];
      const pool = audioPool[src];
      let a = pool.find(a => a.ended || a.paused);
      if (!a) {
        if (pool.length < 3) {
          a = new Audio(src);
          a.volume = vol;
          pool.push(a);
        } else {
          a = pool[0];
        }
      }
      return a;
    }

    function playSound(name) {
      if (localStorage.getItem('sp_setting_sound') === 'false') return;
      const now = performance.now();
      if (_lastSoundTime[name] && now - _lastSoundTime[name] < 95) return;
      _lastSoundTime[name] = now;
      try {
        const a = name === 'firePlayer' ? getAudio('assets/audio/sounds/cannonfire1.mp3', 0.35)
               : name === 'fireNpc' ? getAudio('assets/audio/sounds/cannonfire2.mp3', 0.15)
               : name === 'explosion' ? getAudio('assets/audio/sounds/explosion.mp3', 0.45)
               : null;
        if (!a) return;
        a.currentTime = 0;
        a.play().catch(e => {});
      } catch(e) {}
    }

    let _sharedAudioCtx = null;
    function getSharedAudioContext() {
      try {
        if (!_sharedAudioCtx || _sharedAudioCtx.state === 'closed') {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) _sharedAudioCtx = new AudioCtx();
        }
        if (_sharedAudioCtx && _sharedAudioCtx.state === 'suspended') {
          _sharedAudioCtx.resume().catch(() => {});
        }
        return _sharedAudioCtx;
      } catch (e) {
        return null;
      }
    }

    function playFireSound(durationSec = 1.3) {
      if (localStorage.getItem('sp_setting_sound') === 'false') return;
      try {
        const actx = getSharedAudioContext();
        if (!actx) return;
        
        // 1. Noise Generator (Brown + White noise mix)
        const bufSize = Math.floor(actx.sampleRate * durationSec);
        const buf = actx.createBuffer(1, bufSize, actx.sampleRate);
        const data = buf.getChannelData(0);
        
        let lastOut = 0.0;
        for (let i = 0; i < bufSize; i++) {
          const white = Math.random() * 2 - 1;
          // Brown noise filter (leaky integrator)
          const brown = (lastOut + (0.02 * white)) / 1.02;
          lastOut = brown;
          // Mix brown (deep rumble) and white (high hiss) noise
          data[i] = (brown * 3.5 * 0.7) + (white * 0.3);
        }
        
        const noiseNode = actx.createBufferSource();
        noiseNode.buffer = buf;
        
        // 2. Filter with Modulation
        const filter = actx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(450, actx.currentTime);
        // Modulate filter frequency to create a roaring effect
        filter.frequency.linearRampToValueAtTime(700, actx.currentTime + 0.2);
        
        // Create an LFO to modulate filter frequency for turbulent flame sound
        const lfo = actx.createOscillator();
        lfo.frequency.value = 8; // 8 Hz rumble
        const lfoGain = actx.createGain();
        lfoGain.gain.value = 150; // modulate by +/- 150Hz
        
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);
        lfo.start();
        
        // 3. Gain Envelope
        const mainGain = actx.createGain();
        mainGain.gain.setValueAtTime(0.001, actx.currentTime);
        // Fade in
        mainGain.gain.linearRampToValueAtTime(0.35, actx.currentTime + 0.15);
        // Sustain & slight decay
        mainGain.gain.setValueAtTime(0.35, actx.currentTime + durationSec - 0.3);
        // Fade out
        mainGain.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + durationSec);
        
        // 4. Sub-bass Dragon Roar Oscillator (Triangle wave at 65Hz)
        const subOsc = actx.createOscillator();
        subOsc.type = 'triangle';
        subOsc.frequency.setValueAtTime(65, actx.currentTime);
        subOsc.frequency.exponentialRampToValueAtTime(45, actx.currentTime + 0.5);
        
        const subGain = actx.createGain();
        subGain.gain.setValueAtTime(0.2, actx.currentTime);
        subGain.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.5);
        
        subOsc.connect(subGain);
        subGain.connect(actx.destination);
        
        // Connect noise
        noiseNode.connect(filter);
        filter.connect(mainGain);
        mainGain.connect(actx.destination);
        
        // Start sources
        noiseNode.start();
        subOsc.start();
        
        // Stop LFO and disconnect nodes
        setTimeout(() => {
          try {
            noiseNode.stop();
            subOsc.stop();
            lfo.stop();
            noiseNode.disconnect();
            subOsc.disconnect();
            lfo.disconnect();
            filter.disconnect();
            mainGain.disconnect();
            subGain.disconnect();
          } catch(e) {}
        }, durationSec * 1000 + 100);
        
      } catch(e) {}
    }


    const gCanvas = document.getElementById('gulle-canvas');
    const gCtx = gCanvas ? gCanvas.getContext('2d') : null;
    let gProj = [];
    let gParts = [];
    const MAX_PARTICLES = 110;
    const _shipCenterCache = new Map();
    gParts._rawPush = Array.prototype.push;
    gParts.push = function(...args) {
      if (localStorage.getItem('sp_setting_particles') === 'false') return this.length;
      if (this.length >= MAX_PARTICLES) return this.length;
      return this._rawPush(...args);
    };

    function resizeCanvas() {
      const bf = document.getElementById('battlefield');
      if (!gCanvas || !bf) return;
      gCanvas.width = bf.clientWidth;
      gCanvas.height = bf.clientHeight;
      _shipCenterCache.clear();
    }
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    function triggerScreenShake(intensity = 8, duration = 400) {
      // no-op (titreme tamamen kaldırıldı)
    }

    /* Offscreen gülle görselleri */
    const GULLE_OS = {};

    function buildMisket() {
      const os = document.createElement('canvas');
      os.width = os.height = 32;
      const c = os.getContext('2d');
      const cx = 16, cy = 16, r = 10;
      c.shadowColor = 'rgba(0,0,0,0.9)'; c.shadowBlur = 4; c.shadowOffsetX = 1; c.shadowOffsetY = 2;
      const g = c.createRadialGradient(cx - 3, cy - 3, 0.5, cx, cy, r);
      g.addColorStop(0, '#a8a89a');
      g.addColorStop(0.3, '#6a6a60');
      g.addColorStop(0.7, '#3a3a32');
      g.addColorStop(1, '#111108');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
      // Texture çizgiler
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        c.save(); c.translate(cx, cy); c.rotate(a);
        c.strokeStyle = 'rgba(0,0,0,0.2)'; c.lineWidth = 0.5;
        c.beginPath(); c.moveTo(0, -r); c.quadraticCurveTo(r * 0.3, 0, 0, r); c.stroke();
        c.restore();
      }
      // Parlama
      c.fillStyle = 'rgba(255,255,255,0.4)';
      c.beginPath(); c.arc(cx - 4, cy - 4, 2.5, 0, Math.PI * 2); c.fill();
      return os;
    }

    function buildOyuk() {
      const os = document.createElement('canvas');
      os.width = os.height = 32;
      const c = os.getContext('2d');
      const cx = 16, cy = 16, r = 10;
      c.shadowColor = 'rgba(0,0,0,0.9)'; c.shadowBlur = 4; c.shadowOffsetX = 1; c.shadowOffsetY = 2;
      const g = c.createRadialGradient(cx - 3, cy - 3, 0.5, cx, cy, r);
      g.addColorStop(0, '#c8a878');
      g.addColorStop(0.3, '#8a6840');
      g.addColorStop(0.7, '#5a3a18');
      g.addColorStop(1, '#1a0e04');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
      // Delik
      const hx = cx + 3, hy = cy - 1, hr = 3.5;
      c.fillStyle = '#1a1a1a';
      c.strokeStyle = 'rgba(120,90,50,0.6)'; c.lineWidth = 0.8;
      c.beginPath(); c.arc(hx, hy, hr, 0, Math.PI * 2); c.fill(); c.stroke();
      const ih = c.createRadialGradient(hx, hy, 0, hx, hy, hr);
      ih.addColorStop(0, '#000'); ih.addColorStop(1, '#111');
      c.fillStyle = ih;
      c.beginPath(); c.arc(hx, hy, hr - 0.5, 0, Math.PI * 2); c.fill();
      // Parlama
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.beginPath(); c.arc(cx - 4, cy - 4, 2, 0, Math.PI * 2); c.fill();
      return os;
    }

    function buildElit() {
      const os = document.createElement('canvas');
      os.width = os.height = 40;
      const c = os.getContext('2d');
      const cx = 20, cy = 20, r = 11;
      // Corona
      const cor = c.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.6);
      cor.addColorStop(0, 'rgba(255,180,0,0.3)'); cor.addColorStop(1, 'rgba(255,80,0,0)');
      c.fillStyle = cor;
      c.beginPath(); c.arc(cx, cy, r * 1.6, 0, Math.PI * 2); c.fill();
      c.shadowColor = 'rgba(255,160,0,0.5)'; c.shadowBlur = 8;
      const g = c.createRadialGradient(cx - 3, cy - 3, 0.5, cx, cy, r);
      g.addColorStop(0, '#777760');
      g.addColorStop(0.4, '#333320');
      g.addColorStop(1, '#0d0d05');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
      // Altın şerit
      c.save(); c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.clip();
      c.strokeStyle = 'rgba(255,200,30,0.85)'; c.lineWidth = 2;
      c.shadowColor = '#ffd700'; c.shadowBlur = 5;
      c.beginPath(); c.ellipse(cx, cy, r, r * 0.22, Math.PI * 0.15, 0, Math.PI * 2); c.stroke();
      c.restore();
      // Parlama
      c.fillStyle = 'rgba(255,255,200,0.55)';
      c.beginPath(); c.arc(cx - 4, cy - 5, 3, 0, Math.PI * 2); c.fill();
      return os;
    }

    function buildFireGulle() {
      const os = document.createElement('canvas');
      os.width = os.height = 44;
      const c = os.getContext('2d');
      const cx = 22, cy = 22, r = 11;
      // Outer glow
      const glow = c.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.2);
      glow.addColorStop(0, 'rgba(255,200,50,0.35)');
      glow.addColorStop(0.4, 'rgba(255,80,0,0.15)');
      glow.addColorStop(1, 'rgba(255,0,0,0)');
      c.fillStyle = glow;
      c.beginPath(); c.arc(cx, cy, r * 2.2, 0, Math.PI * 2); c.fill();
      // Core fire
      c.shadowColor = '#ff4400'; c.shadowBlur = 14;
      const g = c.createRadialGradient(cx - 2, cy - 3, 0.5, cx, cy, r);
      g.addColorStop(0, '#fff8e0');
      g.addColorStop(0.15, '#ffdd44');
      g.addColorStop(0.4, '#ff8800');
      g.addColorStop(0.7, '#cc3300');
      g.addColorStop(1, '#440000');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
      // Flame cracks
      for (let i = 0; i < 5; i++) {
        const a = (Math.PI * 2 / 5) * i + Math.random() * 0.5;
        const len = r * (0.5 + Math.random() * 0.4);
        c.save(); c.translate(cx, cy); c.rotate(a);
        c.fillStyle = 'rgba(255,200,50,0.5)';
        c.beginPath(); c.ellipse(len * 0.3, -r * 0.9, 2, 4, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,80,0,0.35)';
        c.beginPath(); c.ellipse(len * 0.5, -r * 0.7, 1.5, 3, 0.3, 0, Math.PI * 2); c.fill();
        c.restore();
      }
      // Bright core
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.beginPath(); c.arc(cx - 3, cy - 4, 3, 0, Math.PI * 2); c.fill();
      return os;
    }

    GULLE_OS[1] = buildMisket();
    GULLE_OS[2] = buildOyuk();
    GULLE_OS[3] = buildElit();
    GULLE_OS[4] = buildFireGulle();

    function buildTiamatBreath() {
      const W = 72, H = 36;
      const os = document.createElement('canvas');
      os.width = W; os.height = H;
      const c = os.getContext('2d');
      const cx = 8, cy = 18;
      const r = 9;
      const glow = c.createRadialGradient(cx, cy, 1, cx, cy, r * 3);
      glow.addColorStop(0, 'rgba(255,220,100,0.5)');
      glow.addColorStop(0.2, 'rgba(255,150,0,0.25)');
      glow.addColorStop(0.5, 'rgba(200,30,0,0.1)');
      glow.addColorStop(1, 'rgba(100,0,0,0)');
      c.fillStyle = glow;
      c.beginPath(); c.arc(cx, cy, r * 3, 0, Math.PI * 2); c.fill();
      c.shadowColor = '#ff2200'; c.shadowBlur = 14;
      const g = c.createRadialGradient(cx - 1, cy - 2, 0.5, cx, cy, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.1, '#fffce0');
      g.addColorStop(0.25, '#ffdd44');
      g.addColorStop(0.5, '#ff8800');
      g.addColorStop(0.75, '#cc2200');
      g.addColorStop(1, '#440000');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
      for (let i = 0; i < 4; i++) {
        const a = -0.4 + (0.8 / 3) * i + Math.random() * 0.2;
        const len = r * (0.4 + Math.random() * 0.4);
        c.save(); c.translate(cx, cy); c.rotate(a);
        c.fillStyle = 'rgba(255,200,50,' + (0.3 + Math.random() * 0.2) + ')';
        c.beginPath(); c.ellipse(len * 0.3 + 4, -r * 0.8, 4, 2.5, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,80,0,' + (0.2 + Math.random() * 0.15) + ')';
        c.beginPath(); c.ellipse(len * 0.6 + 8, -r * 0.6, 5, 2, 0.3, 0, Math.PI * 2); c.fill();
        c.restore();
      }
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.beginPath(); c.arc(cx - 2, cy - 3, 3, 0, Math.PI * 2); c.fill();
      return os;
    }

    GULLE_OS[5] = buildTiamatBreath();
    const GULLE_SIZE = { 1: 5, 2: 5, 3: 7, 4: 8, 5: 12 };

    /* Gemi merkez noktasını al (PvP hareketli modda canlı koordinat, sabit modda 450ms önbellekli) */
    function getShipCenter(nodeId) {
      if (window._pvpDynamicPos && window._pvpDynamicPos[nodeId]) {
        return window._pvpDynamicPos[nodeId];
      }
      const now = performance.now();
      const cached = _shipCenterCache.get(nodeId);
      const cacheTtl = (typeof npc !== 'undefined' && npc && npc.isPvP) ? 32 : 450;
      if (cached && (now - cached.ts) < cacheTtl) {
        return cached.pos;
      }
      const bf = document.getElementById('battlefield');
      const node = document.getElementById(nodeId);
      if (!bf || !node) return { x: 0, y: 0 };
      const img = node.querySelector('.ship-img');
      const br = bf.getBoundingClientRect();
      const nr = img ? img.getBoundingClientRect() : node.getBoundingClientRect();
      
      const isWeeklyBoss = localStorage.getItem('sp_combat_is_weekly_boss') === 'true';
      const isAdmiral = npc && npc.name && npc.name.toLowerCase().includes('admiral');
      const isTiamatCenter = localStorage.getItem('sp_combat_is_tiamat') === 'true';
      
      let yFactor = 0.5;
      if (nodeId === 'npc-node') {
        if (isWeeklyBoss) {
          yFactor = 0.55;
        } else if (isAdmiral) {
          yFactor = 0.5;
        } else if (isTiamatCenter) {
          yFactor = 0.58;
        }
      }
      
      const pos = {
        x: nr.left - br.left + nr.width * 0.5,
        y: nr.top - br.top + nr.height * yFactor
      };
      _shipCenterCache.set(nodeId, { pos, ts: now });
      return pos;
    }



    /* Bezier arc */
    function bezier(t, sx, sy, cx2, cy2, ex, ey) {
      return {
        x: (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx2 + t * t * ex,
        y: (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy2 + t * t * ey
      };
    }

    /* Salvo ateşi */
    function fireSalvo(fromId, toId, ammoType, count, delay) {
      let from = getShipCenter(fromId);
      const to = getShipCenter(toId);
      // Tiamat'ın ağzından ateş çıksın
      const isTiamatFiring = fromId === 'npc-node' && (localStorage.getItem('sp_combat_is_tiamat') === 'true' || window.isTiamatFight === true);
      if (isTiamatFiring) {
        const npcNode = document.getElementById('npc-node');
        const br = document.getElementById('battlefield').getBoundingClientRect();
        
        // 36-frame coordinate offsets relative to 220x220 canvas size
        const TIAMAT_MOUTH_OFFSETS = [
          {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, {x: 77.2, y: 157.6}, 
          {x: 78.3, y: 156.3}, {x: 79.3, y: 154.9}, {x: 80.4, y: 153.7}, {x: 81.4, y: 152.4}, {x: 82.4, y: 151.0}, {x: 83.5, y: 149.8}, 
          {x: 84.3, y: 148.2}, {x: 85.0, y: 146.7}, {x: 85.8, y: 145.1}, {x: 86.6, y: 143.5}, {x: 87.4, y: 142.0}, {x: 88.2, y: 140.4}, 
          {x: 86.9, y: 140.4}, {x: 85.5, y: 140.4}, {x: 84.3, y: 140.4}, {x: 83.0, y: 140.4}, {x: 81.6, y: 140.4}, {x: 80.4, y: 140.4}, 
          {x: 80.0, y: 142.0}, {x: 79.9, y: 143.5}, {x: 79.6, y: 145.1}, {x: 79.3, y: 146.7}, {x: 79.1, y: 148.2}, {x: 78.8, y: 149.8}, 
          {x: 78.5, y: 151.0}, {x: 78.3, y: 152.4}, {x: 78.0, y: 153.7}, {x: 77.7, y: 154.9}, {x: 77.5, y: 156.3}
        ];

        function getMouthPos() {
          let mx = br.width * 0.8; // absolute fallback
          let my = br.height * 0.35;
          const tCanv = npcNode ? npcNode.querySelector('canvas.ship-img') : null;
          if (tCanv) {
            const nr = tCanv.getBoundingClientRect();
            if (nr.width > 10 && nr.height > 10) {
              const currentFrame = window.tiamatCurrentFrame || 0;
              const offset = TIAMAT_MOUTH_OFFSETS[currentFrame] || TIAMAT_MOUTH_OFFSETS[0];
              const scale = nr.width / 220;
              mx = nr.left - br.left + offset.x * scale;
              my = nr.top - br.top + offset.y * scale;
            } else {
              const wr = npcNode.getBoundingClientRect();
              mx = wr.left - br.left + wr.width * 0.32;
              my = wr.top - br.top + wr.height * 0.76;
            }
          } else {
            const wr = npcNode.getBoundingClientRect();
            mx = wr.left - br.left + wr.width * 0.32;
            my = wr.top - br.top + wr.height * 0.76;
          }
          return { x: mx, y: my };
        }

        const startFrom = getMouthPos();
        from = startFrom;
        const BREATH_DURATION = 1300;
        
        playFireSound(BREATH_DURATION / 1000);

        const dx = to.x - startFrom.x;
        const dy = to.y - startFrom.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const ux = dx / dist;
        const uy = dy / dist;
        const px = -uy;
        const py = ux;
        const startTime = performance.now();

        const fireInterval = setInterval(() => {
          const elapsed = performance.now() - startTime;
          if (elapsed >= BREATH_DURATION) {
            clearInterval(fireInterval);
            const endFrom = getMouthPos();
            for (let fi = 0; fi < 5; fi++) {
              setTimeout(() => {
                if (!active) return;
                const bSpeed = 10 + Math.random() * 5;
                const bSpread = (Math.random() - 0.5) * 6;
                gParts.push({
                  x: endFrom.x + (Math.random() - 0.5) * 20,
                  y: endFrom.y + (Math.random() - 0.5) * 16,
                  vx: ux * bSpeed + px * bSpread,
                  vy: uy * bSpeed + py * bSpread,
                  radius: 12 + Math.random() * 6,
                  alpha: 1,
                  decay: 0.006 + Math.random() * 0.004,
                  color: 'rgba(255,220,50,',
                  isFlame: true,
                  growth: 0.12,
                  gravity: 0.03
                });
              }, fi * 120);
            }
            return;
          }

          const phase = elapsed / BREATH_DURATION;
          const intensity = phase < 0.1 ? phase * 10 : phase > 0.8 ? (1 - phase) / 0.2 : 1;
          const currentFrom = getMouthPos();

          // ön kıvılcım
          if (phase < 0.08 && Math.random() < 0.4) {
            gParts.push({
              x: currentFrom.x + (Math.random() - 0.5) * 6,
              y: currentFrom.y + (Math.random() - 0.5) * 6,
              vx: ux * (4 + Math.random() * 3) + px * (Math.random() - 0.5) * 2,
              vy: uy * (4 + Math.random() * 3) + py * (Math.random() - 0.5) * 2,
              radius: 4 + Math.random() * 4,
              alpha: 0.6,
              decay: 0.05 + Math.random() * 0.03,
              color: 'rgba(180,170,150,',
              isFlame: false,
              growth: 0.2,
              gravity: -0.01
            });
          }

          // ana alev
          const pCount = Math.round(2 + 3 * intensity + Math.random() * 2);
          for (let i = 0; i < pCount; i++) {
            const speed = 12 + Math.random() * 12 * intensity;
            const spread = (Math.random() - 0.5) * (3 + 2 * (1 - intensity));
            const sx = currentFrom.x + (Math.random() - 0.5) * 22 + (Math.random() - 0.5) * 12;
            const sy = currentFrom.y + (Math.random() - 0.5) * 22 + (Math.random() - 0.5) * 12;
            const travelTime = dist / (speed + 0.1);
            const decay = 1 / (travelTime + Math.random() * 4);
            const colors = ['rgba(255,255,255,', 'rgba(255,230,60,', 'rgba(255,120,0,', 'rgba(200,40,0,'];
            const color = colors[Math.random() < 0.15 ? 0 : Math.random() < 0.4 ? 1 : Math.random() < 0.8 ? 2 : 3];
            gParts.push({
              x: sx, y: sy, vx: ux * speed + px * spread, vy: uy * speed + py * spread,
              radius: 4 + Math.random() * 5.5,
              alpha: 0.8 + Math.random() * 0.2,
              decay: decay * (0.85 + Math.random() * 0.3),
              color, isFlame: true,
              targetNodeId: toId,
              growth: 0.14 + Math.random() * 0.16,
              gravity: -0.01 + Math.random() * 0.02
            });
          }
        }, 20);
        return;
      }
      const cx2 = (from.x + to.x) / 2 + (Math.random() - 0.5) * 20;
      const cy2 = (from.y + to.y) / 2 - 60;

      const soundName = fromId === 'player-node' ? 'firePlayer' : 'fireNpc';
      playSound(soundName); // Salvo başına sadece tek 1 defa top atış sesi çalsın

      for (let i = 0; i < count; i++) {
        setTimeout(() => {
          if (!active) return;
          const liveFrom = getShipCenter(fromId);
          const liveTo = getShipCenter(toId);
          const isPvpLive = !!(typeof npc !== 'undefined' && npc && npc.isPvP);
          const shotDist = Math.hypot(liveTo.x - liveFrom.x, liveTo.y - liveFrom.y);
          const arcH = isPvpLive ? Math.min(44, Math.max(16, shotDist * 0.22)) : 58;
          const spread = isPvpLive ? (Math.random() - 0.5) * 4 : (Math.random() - 0.5) * 18;
          const liveCx2 = (liveFrom.x + liveTo.x) / 2 + (isPvpLive ? spread : ((Math.random() - 0.5) * 20 + spread));
          const liveCy2 = (liveFrom.y + liveTo.y) / 2 - arcH;
          gProj.push({
            ammo: ammoType,
            fromId: fromId,
            toId: toId,
            isPvp: isPvpLive,
            sx: liveFrom.x, sy: liveFrom.y,
            ex: liveTo.x, ey: liveTo.y,
            spreadX: isPvpLive ? (Math.random() - 0.5) * 4 : (Math.random() - 0.5) * 12,
            spreadY: isPvpLive ? (Math.random() - 0.5) * 4 : (Math.random() - 0.5) * 10,
            cx2: liveCx2, cy2: liveCy2,
            startTime: performance.now(),
            duration: isTiamatFiring ? 700 : (isPvpLive ? 650 : 1500),
            done: false
          });
          if (isTiamatFiring) {
            for (let e = 0; e < 2; e++) {
              const eAngle = Math.random() * Math.PI * 2;
              const eSpeed = 0.6 + Math.random() * 1.0;
              gParts.push({
                x: from.x + (Math.random() - 0.5) * 6,
                y: from.y + (Math.random() - 0.5) * 6,
                vx: Math.cos(eAngle) * eSpeed,
                vy: Math.sin(eAngle) * eSpeed,
                radius: 0.4 + Math.random() * 0.6,
                alpha: 0.7 + Math.random() * 0.3,
                decay: 0.03 + Math.random() * 0.03,
                color: ['rgba(255,200,50,', 'rgba(255,100,0,'][Math.floor(Math.random() * 2)],
                isEmber: true,
                gravity: 0.04
              });
            }
          }
        }, i * delay);
      }
    }

    /* Gülle çizim (yoğun sahnede GPU yoran shadowBlur'u otomatik kapatır) */
    function drawGulle(ammo, x, y, t, sx, sy, highLoad) {
      const os = GULLE_OS[ammo];
      const size = GULLE_SIZE[ammo];
      if (!os || !size) return;
      gCtx.save();

      gCtx.translate(x, y);

      if (!highLoad) {
        if (ammo === 3) {
          const pulse = 0.6 + Math.sin(t * Math.PI * 14) * 0.4;
          gCtx.shadowColor = '#ffd700';
          gCtx.shadowBlur = 8 * pulse;
        } else if (ammo === 4) {
          const pulse = 0.7 + Math.sin(t * Math.PI * 12) * 0.3;
          gCtx.shadowColor = '#ff2200';
          gCtx.shadowBlur = 14 * pulse;
        } else if (ammo === 5) {
          const pulse = 0.8 + Math.sin(t * Math.PI * 18) * 0.2;
          gCtx.shadowColor = '#ff4400';
          gCtx.shadowBlur = 14 * pulse;
        }
      }

      gCtx.drawImage(os, -size, -size, size * 2, size * 2);
      gCtx.restore();
    }

    /* Çarpma anında kıvılcım/patlama efektleri */
    function createExplosion(x, y, ammo) {
      let count, speedRange, radiusRange, decayRange, colors, useGravity;
      if (ammo === 5) {
        count = 18 + Math.floor(Math.random() * 8);
        speedRange = [1.5, 3.0];
        radiusRange = [1.5, 3.0];
        decayRange = [0.02, 0.04];
        colors = ['rgba(255,255,200,', 'rgba(255,200,50,', 'rgba(255,150,0,', 'rgba(255,80,0,', 'rgba(200,30,0,'];
        useGravity = 0.03;
      } else if (ammo === 4) {
        count = 12 + Math.floor(Math.random() * 6);
        speedRange = [1.2, 2.5];
        radiusRange = [1.2, 2.5];
        decayRange = [0.025, 0.045];
        colors = ['rgba(255,200,50,', 'rgba(255,150,0,', 'rgba(255,80,0,', 'rgba(200,30,0,'];
        useGravity = 0.04;
      } else {
        count = 4 + Math.floor(Math.random() * 3);
        speedRange = [0.6, 1.5];
        radiusRange = [0.8, 1.8];
        decayRange = [0.05, 0.09];
        colors = null;
        useGravity = 0.08;
      }

      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = speedRange[0] + Math.random() * (speedRange[1] - speedRange[0]);
        
        let color;
        if (colors) {
          color = colors[Math.floor(Math.random() * colors.length)];
        } else {
          if (ammo === 3) color = 'rgba(255, 215, 0, ';
          else if (ammo === 2) color = 'rgba(210, 135, 55, ';
          else color = 'rgba(230, 95, 20, ';
        }

        // Embers for ammo 4
        const isEmber = (ammo === 4 || ammo === 5) && Math.random() > 0.55;
        
        gParts.push({
          x: x,
          y: y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (ammo === 4 ? 0.8 : 0.4),
          radius: (isEmber ? 0.5 : radiusRange[0] + Math.random() * (radiusRange[1] - radiusRange[0])),
          alpha: 1.0,
          decay: decayRange[0] + Math.random() * (decayRange[1] - decayRange[0]),
          color: color,
          isEmber: !!isEmber,
          gravity: useGravity
        });
      }
    }

    /* Ana canvas döngüsü */
    function gLoop() {
      if (!gCtx || !gCanvas) return;
      if (!active && gProj.length === 0 && gParts.length === 0) {
        gCtx.clearRect(0, 0, gCanvas.width, gCanvas.height);
        return;
      }
      gCtx.clearRect(0, 0, gCanvas.width, gCanvas.height);

      const now = performance.now();
      const playerCenter = getShipCenter('player-node');
      const highLoad = gProj.length > 10 || gParts.length > 35;
      const trailSteps = highLoad ? 2 : 4;
      
      // Gülleler
      for (let i = gProj.length - 1; i >= 0; i--) {
        const p = gProj[i];
        if (p.done) {
          gProj[i] = gProj[gProj.length - 1];
          gProj.pop();
          continue;
        }

        const elapsed = now - p.startTime;
        const t = Math.min(1.0, elapsed / p.duration); // Delta-time bazlı t hesabı

        // Hareketli PvP modunda güllenin hedef noktasını rakip geminin anlık konumuna mesafeye uyumlu yayla güncelle
        if (p.toId && window._pvpDynamicPos && window._pvpDynamicPos[p.toId]) {
          const liveTarget = window._pvpDynamicPos[p.toId];
          p.ex = liveTarget.x + (p.spreadX || 0);
          p.ey = liveTarget.y + (p.spreadY || 0);
          const curDist = Math.hypot(p.ex - p.sx, p.ey - p.sy);
          const arcH = p.isPvp ? Math.min(44, Math.max(16, curDist * 0.22)) : 55;
          p.cx2 = (p.sx + p.ex) * 0.5 + (p.spreadX || 0);
          p.cy2 = (p.sy + p.ey) * 0.5 - arcH;
        }

        if (t >= 1.0) {
          p.done = true;
          createExplosion(p.ex, p.ey, p.ammo);
          continue;
        }

        const pos = p.ammo === 5
          ? { x: p.sx + (p.ex - p.sx) * t, y: p.sy + (p.ey - p.sy) * t }
          : bezier(t, p.sx, p.sy, p.cx2, p.cy2, p.ex, p.ey);

        // İz
        for (let k = 1; k <= trailSteps; k++) {
          const tp = Math.max(0, t - k * 0.03);
          const tp2 = p.ammo === 5
            ? { x: p.sx + (p.ex - p.sx) * tp, y: p.sy + (p.ey - p.sy) * tp }
            : bezier(tp, p.sx, p.sy, p.cx2, p.cy2, p.ex, p.ey);
          gCtx.save();
          gCtx.globalAlpha = (0.15 - k * 0.03) * (1 - t * 0.5);
          
          if (p.ammo === 4) {
            gCtx.fillStyle = `rgba(255,${150 - k * 30},0,${(0.35 - k * 0.06) * (1 - t * 0.4)})`;
          } else if (p.ammo === 5) {
            gCtx.fillStyle = `rgba(255,${200 - k * 40},${40 - k * 10},${(0.45 - k * 0.08) * (1 - t * 0.3)})`;
          } else if (p.ammo === 3) {
            gCtx.fillStyle = '#ffa500';
          } else {
            gCtx.fillStyle = '#888';
          }
          
          gCtx.beginPath();
          gCtx.arc(tp2.x, tp2.y, Math.max(1, (GULLE_SIZE[p.ammo] - 2) * (1 - k * 0.15)), 0, Math.PI * 2);
          gCtx.fill();
          gCtx.restore();
        }

        drawGulle(p.ammo, pos.x, pos.y, t, p.sx, p.sy, highLoad);

        // Tiamat ateş topu uçuşu — hafif kıvılcım izi
        if (p.ammo === 5 && Math.random() > 0.5) {
          gParts.push({
            x: pos.x + (Math.random() - 0.5) * 8,
            y: pos.y + (Math.random() - 0.5) * 8,
            vx: (Math.random() - 0.5) * 0.6,
            vy: (Math.random() - 0.5) * 0.6 - 0.3,
            radius: 0.4 + Math.random() * 0.8,
            alpha: 0.7 + Math.random() * 0.3,
            decay: 0.03 + Math.random() * 0.03,
            color: ['rgba(255,200,50,', 'rgba(255,100,0,'][Math.floor(Math.random() * 2)],
            isEmber: true,
            gravity: 0.03
          });
        }
      }

      // Tiamat yarı can yanma kıvılcımları
      if (isTiamat && window._tiamatBurning && Math.random() > 0.35) {
        const npcNode = document.getElementById('npc-node');
        const tCanv = npcNode ? npcNode.querySelector('.ship-img') : null;
        if (tCanv) {
          const nr = tCanv.getBoundingClientRect();
          const br = document.getElementById('battlefield').getBoundingClientRect();
          const bx = nr.left - br.left, by = nr.top - br.top;
          for (let e = 0; e < 3; e++) {
            gParts.push({
              x: bx + 30 + Math.random() * 160,
              y: by + 30 + Math.random() * 80,
              vx: (Math.random() - 0.5) * 0.6,
              vy: -0.5 - Math.random() * 1.0,
              radius: 0.3 + Math.random() * 0.7,
              alpha: 0.5 + Math.random() * 0.5,
              decay: 0.015 + Math.random() * 0.02,
              color: ['rgba(255,200,50,', 'rgba(255,100,0,', 'rgba(200,50,0,'][Math.floor(Math.random() * 3)],
              isEmber: true,
              gravity: -0.02
            });
          }
        }
      }

      // Parçacıklar (Patlama efektleri)
      for (let i = gParts.length - 1; i >= 0; i--) {
        const pt = gParts[i];
        pt.x += pt.vx;
        pt.y += pt.vy;

        // Tiamat alevlerinin hedef gemiye (oyuncu veya etraftaki müttefik gemi) çarptığını kontrol et
        const flameCenter = pt.targetNodeId ? getShipCenter(pt.targetNodeId) : playerCenter;
        if (pt.isFlame && pt.vx < 0 && flameCenter) {
          const dx = pt.x - flameCenter.x;
          const dy = pt.y - flameCenter.y;
          const distToPlayer = Math.sqrt(dx * dx + dy * dy);
          if (distToPlayer < 45) {
            // Çarpma anında kıvılcım (splash) saç
            const splashCount = Math.random() < 0.35 ? 2 : 1;
            for (let k = 0; k < splashCount; k++) {
              gParts.push({
                x: pt.x,
                y: pt.y,
                vx: 2 + Math.random() * 5, // sağa doğru sıçrasın (splash back)
                vy: (Math.random() - 0.5) * 6,
                radius: 1.5 + Math.random() * 2,
                alpha: 1.0,
                decay: 0.02 + Math.random() * 0.025,
                color: Math.random() < 0.65 ? 'rgba(255,200,50,' : 'rgba(255,100,0,',
                isEmber: true,
                gravity: 0.04 + Math.random() * 0.03
              });
            }
            pt.alpha = 0; // alevi söndür
          }
        }

        if (pt.growth) pt.radius += pt.growth;
        pt.vy += pt.gravity !== undefined ? pt.gravity : 0.08;
        pt.vx *= 0.98;
        pt.alpha -= pt.decay;
        
        if (pt.alpha <= 0) {
          gParts[i] = gParts[gParts.length - 1];
          gParts.pop();
          continue;
        }

        gCtx.save();
        gCtx.globalAlpha = pt.alpha;
        gCtx.fillStyle = pt.color + pt.alpha + ')';
        
        if (pt.isEmber) {
          if (!highLoad) {
            gCtx.shadowColor = '#ff4400';
            gCtx.shadowBlur = 3;
          }
          gCtx.fillStyle = '#ffaa33';
          gCtx.globalAlpha = pt.alpha * 0.8;
          gCtx.beginPath(); gCtx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2); gCtx.fill();
        } else if (pt.isFlame) {
          if (!highLoad) {
            gCtx.shadowColor = 'rgba(230, 60, 0, 0.4)';
            gCtx.shadowBlur = 6 * pt.alpha;
          }
          
          const grad = gCtx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, pt.radius * 2.0);
          if (pt.color.includes('255,255,255')) { // Core hot yellow/white
            grad.addColorStop(0, 'rgba(255,255,200,' + pt.alpha + ')');
            grad.addColorStop(0.3, 'rgba(255,160,0,' + pt.alpha * 0.8 + ')');
            grad.addColorStop(0.8, 'rgba(200,50,0,' + pt.alpha * 0.3 + ')');
            grad.addColorStop(1, 'rgba(120,20,0,0)');
          } else if (pt.color.includes('255,230,60')) { // Yellow-Orange
            grad.addColorStop(0, 'rgba(255,200,50,' + pt.alpha + ')');
            grad.addColorStop(0.4, 'rgba(230,80,0,' + pt.alpha * 0.7 + ')');
            grad.addColorStop(1, 'rgba(150,20,0,0)');
          } else if (pt.color.includes('255,120,0')) { // Orange
            grad.addColorStop(0, 'rgba(240,100,0,' + pt.alpha + ')');
            grad.addColorStop(0.5, 'rgba(180,30,0,' + pt.alpha * 0.6 + ')');
            grad.addColorStop(1, 'rgba(90,10,0,0)');
          } else { // Red / Smoke
            grad.addColorStop(0, 'rgba(180,30,0,' + pt.alpha * 0.8 + ')');
            grad.addColorStop(0.6, 'rgba(80,10,5,' + pt.alpha * 0.4 + ')');
            grad.addColorStop(1, 'rgba(40,5,2,0)');
          }
          
          gCtx.fillStyle = grad;
          gCtx.beginPath();
          gCtx.arc(pt.x, pt.y, pt.radius * 2.2, 0, Math.PI * 2);
          gCtx.fill();
        } else if (pt.color.includes('255,200') || pt.color.includes('255,215') || pt.color.includes('255,')) {
          gCtx.shadowColor = '#ffd700';
          gCtx.shadowBlur = 5;
          gCtx.beginPath(); gCtx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2); gCtx.fill();
        } else {
          gCtx.shadowColor = pt.color.includes('220') ? '#ff2200' : 'transparent';
          gCtx.shadowBlur = pt.color.includes('220') ? 3 : 0;
          gCtx.beginPath(); gCtx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2); gCtx.fill();
        }
        
        gCtx.restore();
      }

      requestAnimationFrame(gLoop);
    }
    requestAnimationFrame(gLoop);

    /* ══════════════════════════════════════════════
       OYUN STATE
    ══════════════════════════════════════════════ */
    let active = true;

    const savedAmmo = parseInt(localStorage.getItem('sp_selected_ammo')) || 1;
    const savedBarut = localStorage.getItem('sp_use_barut') === 'true';
    const savedZirh = localStorage.getItem('sp_use_zirh') === 'true';

    var player = {
      name: t('captain'),
      hp: 15000, maxHp: 15000,
      ammo: savedAmmo, barut: savedBarut, zirh: savedZirh
    };

    var isWeeklyBoss = false;
    var isTiamat = false;
    const npcNameEl = document.getElementById('npc-name');
    var npc = { name: '', img: '', hp: 0, maxHp: 0 };

    async function fetchPlayerData() {
      try {
        const res = await fetch((window.__API_URL__ || window.location.origin) + '/api/player/me', {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('sp_token')}` }
        });
        if (res.ok) {
          const data = await res.json();
          player.name = data.display_name || data.username;
          document.getElementById('player-name').textContent = player.name;
          document.getElementById('player-pid').textContent = `#ID:${data.id}`;
          
          // Ana rütbe ikonu (sol)
          const rankLeftEl = document.getElementById('player-rank-left');
          if (rankLeftEl) {
            const rankSrc = `assets/ui/rank/rank${data.rankBadge || 13}.png`;
            rankLeftEl.src = rankSrc;
            rankLeftEl.title = data.rankName || t('rank_13');
            rankLeftEl.classList.remove('hidden');
          }
          // PvP rütbe ikonu (sağ)
          const rankRightEl = document.getElementById('player-rank-right');
          if (rankRightEl) {
            if (data.pvpRankBadge) {
              rankRightEl.src = `assets/ui/pvp-badges/${data.pvpRankBadge}.png`;
              rankRightEl.title = data.pvpRankName || '';
              rankRightEl.classList.remove('hidden');
            } else {
              rankRightEl.classList.add('hidden');
            }
          }

          // Seçilen Elit Gemi görselinin savaş açısına (3.png veya 11.png) göre dinamik uygulanması
          const shipLvl = parseInt(data.ship_level) || 0;
          const visLvl = data.visual_ship_level != null ? parseInt(data.visual_ship_level) : null;
          const displayLvl = (visLvl != null && visLvl >= 0) ? visLvl : shipLvl;
          const activeDesign = data.active_design;
          const currentHpPct = (data.hp / data.max_hp) * 100;
          const targetImageName = (currentHpPct <= 50) ? '11.png' : '3.png';
          
          let shipBaseFolder;
          if (activeDesign) {
            const designFolder = activeDesign === 'kristal_queen' ? 'kristalquen' : activeDesign;
            shipBaseFolder = `assets/items/shop/${designFolder}`;
          } else if (displayLvl > 0) {
            shipBaseFolder = `assets/ships/elitship/elit${displayLvl}/images`;
          } else {
            shipBaseFolder = `assets/ships/elitship/default`;
          }
          window._playerShipBaseFolder = shipBaseFolder;
          const shipImgSrc = `${shipBaseFolder}/${targetImageName}`;
          const playerShipImg = document.querySelector('.player-wrap .ship-img');
          if (playerShipImg && !(npc && npc.isPvP)) {
            playerShipImg.onload = repositionFires;
            playerShipImg.onerror = function(){ this.onerror = null; };
            playerShipImg.src = shipImgSrc;
          }

          // Gemi verilerini player'a kaydet (cache/sp_player güncellemeleri için)
          player.ship_level = data.ship_level;
          player.visual_ship_level = data.visual_ship_level;
          player.active_design = data.active_design;

          // Önbelleği güncelle (sonraki sayfa yüklemelerinde transition.js güncel veriyi kullansın)
          try {
            const existing = JSON.parse(localStorage.getItem('sp_player') || '{}');
            existing.ship_level = data.ship_level;
            existing.visual_ship_level = data.visual_ship_level;
            existing.active_design = data.active_design;
            existing.hp = data.hp;
            existing.max_hp = data.max_hp;
            existing.level = data.level;
            existing.gold = data.gold;
            existing.pearl = data.pearl;
            existing.xp = data.xp;
            localStorage.setItem('sp_player', JSON.stringify(existing));
          } catch (_) {}

          // Envanter miktarlarını player nesnesine atalım
          player.ammoQtys = {};
          if (data.ammo) data.ammo.forEach(a => player.ammoQtys[a.ammo_type] = a.quantity);
          player.itemQtys = {};
          if (data.items) data.items.forEach(i => player.itemQtys[i.item_type] = i.quantity);

          // Sıfır olan barut/zırhların aktifliğini kapat
          if (!player.itemQtys['barut'] || player.itemQtys['barut'] === 0) {
            player.barut = false;
            localStorage.setItem('sp_use_barut', 'false');
          }
          if (!player.itemQtys['zirh'] || player.itemQtys['zirh'] === 0) {
            player.zirh = false;
            localStorage.setItem('sp_use_zirh', 'false');
          }

          if (typeof renderSlots === 'function') renderSlots();
        }
      } catch (e) {
        logError('fetchPlayerData', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }
    }
    window._playerDataPromise = fetchPlayerData();

    refreshHP();

    /* HP */
    function hpColor(pct) {
      if (pct > 60) return 'linear-gradient(90deg,#1a7a2e,#27ae60,#2ecc71)';
      if (pct > 30) return 'linear-gradient(90deg,#7a5a00,#e6a817,#f1c40f)';
      if (pct > 15) return 'linear-gradient(90deg,#7a2500,#e05010,#e67e22)';
      return 'linear-gradient(90deg,#7a0a0a,#c0392b,#e74c3c)';
    }
    function refreshHP() {
      const isWeeklyBoss = localStorage.getItem('sp_combat_is_weekly_boss') === 'true';
      const pp = Math.max(0, player.hp / player.maxHp * 100);
      const np = isWeeklyBoss ? 100 : Math.max(0, npc.hp / npc.maxHp * 100);
      const pf = document.getElementById('player-hp-fill');
      const nf = document.getElementById('npc-hp-fill');
      pf.style.width = pp + '%'; pf.style.background = hpColor(pp);
      nf.style.width = np + '%'; nf.style.background = hpColor(np);
      document.getElementById('player-hp-txt').textContent = fmt(Math.ceil(player.hp)) + ' / ' + fmt(player.maxHp);
      
      if (isWeeklyBoss) {
        const bossDmg = Number(localStorage.getItem('sp_boss_dmg_dealt') || 0);
        const dmgLabel = (typeof t === 'function' && t('weekly_boss_dmg_dealt') !== 'weekly_boss_dmg_dealt')
          ? t('weekly_boss_dmg_dealt')
          : 'Damage Dealt';
        document.getElementById('npc-hp-txt').textContent = dmgLabel + ': ' + fmt(bossDmg);
      } else {
        document.getElementById('npc-hp-txt').textContent = fmt(Math.ceil(npc.hp)) + ' / ' + fmt(npc.maxHp);
      }

      // Tiamat yarı can yanma efekti
      if (isTiamat) {
        const npcCanvas = document.getElementById('npc-img');
        if (np <= 50) {
          if (!window._tiamatBurning) {
            window._tiamatBurning = true;
            if (npcCanvas && npcCanvas.style) {
              npcCanvas.style.boxShadow = 'inset 0 0 60px 30px rgba(255,0,0,0.4), 0 0 30px rgba(255,100,0,0.3)';
              npcCanvas.style.borderRadius = '50%';
            }
          }
        } else {
          if (window._tiamatBurning) {
            window._tiamatBurning = false;
            if (npcCanvas && npcCanvas.style) {
              npcCanvas.style.boxShadow = 'none';
              npcCanvas.style.borderRadius = '';
            }
          }
        }
      }

      // NPC Yelken Düşürme (HP <= 50% ise -> 9.png, aksi halde -> 1.png) veya Kule Hasarlı görseli - Darbe anında anlık geçiş
      // PvP hareketli modda 8 yönlü görselleri fight-pvp.js kendi yönetir (çakışma önlenir)
      const npcImg = document.getElementById('npc-img');
      if (npcImg && npcImg.src && !npc.isPvP) {
        if (isWeeklyBoss || isTiamat) {
          // Boss hasar görsel geçişi yok
        } else if (npc.isTower && npc.fullImg) {
          const target = (np <= 50 && npc.damagedImg) ? npc.damagedImg : npc.fullImg;
          const targetUrl = new URL(target, window.location.origin).href;
          if (npcImg.src !== targetUrl) {
            npcImg.src = target;
            npcImg.style.transform = target === npc.damagedImg ? 'none' : 'scaleX(-1)';
            npcImg.onload = repositionFires;
          }
        } else {
          const parts = npcImg.src.split('/');
          const last = parts[parts.length - 1];
          const match = last.match(/^(\d+)\.png$/);
          if (match) {
            const target = (np <= 50) ? '9.png' : '1.png';
            if (last !== target) {
              parts[parts.length - 1] = target;
              npcImg.onload = repositionFires;
              npcImg.src = parts.join('/');
            }
          }
        }
      }

      // Oyuncu Yelken Düşürme (HP <= 50% ise -> 11.png, aksi halde -> 3.png) - Darbe anında anlık geçiş
      const playerShipImg = document.querySelector('.player-wrap .ship-img');
      if (playerShipImg && playerShipImg.src && !npc.isPvP) {
        const parts = playerShipImg.src.split('/');
        const last = parts[parts.length - 1];
        const match = last.match(/^(\d+)\.png$/);
        if (match) {
          const target = (pp <= 50) ? '11.png' : '3.png';
          if (last !== target) {
            parts[parts.length - 1] = target;
            playerShipImg.onload = repositionFires;
            playerShipImg.src = parts.join('/');
          }
        }
      }

      toggleSmoke('player-smoke', pp < 40);
      toggleSmoke('npc-smoke', np < 40);
      toggleFire('player-fire', pp <= 50);
      toggleFire('npc-fire', np <= 50);
    }
    window.addEventListener('languageChanged', function () {
      try { if (typeof refreshHP === 'function') refreshHP(); } catch (_) {}
    });

    function fmt(n) { return Number(n).toLocaleString('en-US'); }
    function toggleSmoke(id, on) { const el = document.getElementById(id); if (!el) return; if (on) { el.classList.add('visible'); el.style.opacity = '1'; } else { el.classList.remove('visible'); el.style.opacity = '0'; } }
    function toggleFire(id, on) {
      const el = document.getElementById(id);
      if (el) { el.style.opacity = on ? '0.75' : '0'; }
    }

    function repositionFires() {
      const isPvpLive = !!(typeof npc !== 'undefined' && npc && npc.isPvP);
      ['player', 'npc'].forEach(side => {
        const wrap = document.querySelector(`.${side}-wrap`);
        const img = wrap ? wrap.querySelector('.ship-img') : null;
        const fire = document.getElementById(`${side}-fire`);
        if (!wrap || !img || !fire) return;
        if (isPvpLive) {
          const rw = img.offsetWidth || 60;
          const rh = img.offsetHeight || 60;
          fire.style.left = (img.offsetLeft || 0) + 'px';
          fire.style.top = ((img.offsetTop || 0) + Math.round(rh * 0.15)) + 'px';
          fire.style.width = rw + 'px';
          fire.style.height = Math.round(rh * 0.85) + 'px';
          fire.style.transform = 'none';
          return;
        }
        const wr = wrap.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        const rw = ir.width;
        const rh = ir.height;
        if (rw === 0 || rh === 0) return;
        fire.style.left = (ir.left - wr.left) + 'px';
        fire.style.top = (ir.top - wr.top + Math.round(rh * 0.15)) + 'px';
        fire.style.width = rw + 'px';
        fire.style.height = Math.round(rh * 0.85) + 'px';
        fire.style.transform = 'none';
      });
    }

    /* Flash — küçük (Kullanıcı isteğiyle kapatıldı) */
    function flash(who) {
      // no-op
    }

    /* Hasar sayısı — herkesin tekil hasarı bağımsız olarak üst üste/yan yana görünür, silinmez ve toplanmaz */
    function spawnDmg(nodeId, amount, color, icon) {
      playSound('explosion'); // Gülle çarpma / patlama sesi (throttled)
      const isPvpLive = !!(typeof npc !== 'undefined' && npc && npc.isPvP);

      // Hareketli PvP'de hasar yazısını doğrudan gemi düğümünün üstüne bağla (sıfır kayma, tam gemi üstünde)
      if (isPvpLive) {
        const shipNode = document.getElementById(nodeId);
        if (shipNode) {
          const el = document.createElement('div');
          el.className = 'dmg-static';
          el.style.left = '50%';
          el.style.top = '-18px';
          el.innerHTML = (icon ? `<span class="dmg-icon">${icon}</span>` : '')
            + `<span class="dmg-val" style="color:${color}">${fmt(amount)}</span>`;
          shipNode.appendChild(el);
          setTimeout(() => el.remove(), 1450);
          return;
        }
      }

      const parent = document.getElementById('battlefield');
      if (!parent) return;

      const center = getShipCenter(nodeId);
      if (!center || (center.x === 0 && center.y === 0)) return;

      // Aynı hedefe çok oyuncu aynı anda vurduğunda herkesin kendi tekil hasarı görünsün (hafif dağılım ile üst üste binebilir)
      const isBossNode = nodeId === 'npc-node' && !isPvpLive;
      const jitterX = isBossNode ? Math.round((Math.random() - 0.5) * 52) : Math.round((Math.random() - 0.5) * 14);
      const jitterY = isBossNode ? Math.round((Math.random() - 0.5) * 32) : 0;

      const el = document.createElement('div');
      el.className = 'dmg-static';
      el.style.left = (center.x + jitterX) + 'px';
      el.style.top = (center.y - 32 + jitterY) + 'px';
      el.innerHTML = (icon ? `<span class="dmg-icon">${icon}</span>` : '')
        + `<span class="dmg-val" style="color:${color}">${fmt(amount)}</span>`;
      parent.appendChild(el);
      setTimeout(() => el.remove(), 1450);
    }

    /* Patlama karelerini belleğe bir kez preload et ve hedef başına tek DOM elementi yeniden kullan (60 FPS garantisi) */
    const _hitFrameUrls = [];
    const _activeHitAnims = new Map();
    (function() {
      for (var i = 0; i < 24; i++) {
        var u = 'assets/effects/fight/atack/' + (i * 2 + 1) + '.png';
        _hitFrameUrls.push(u);
        var img = new Image();
        img.src = u;
      }
    })();

    function playHitAnim(nodeId) {
      const isPvpLive = !!(typeof npc !== 'undefined' && npc && npc.isPvP);

      // Hareketli PvP'de çarpma patlamasını doğrudan gemi düğümünün içine (ship-img merkezine) bağla -> sıfır gecikme, %100 gemi üstünde
      if (isPvpLive) {
        const shipNode = document.getElementById(nodeId);
        if (!shipNode) return;
        const shipImg = shipNode.querySelector('.ship-img');
        const imgCenterY = shipImg ? Math.round((shipImg.offsetTop || 0) + (shipImg.offsetHeight || 60) * 0.5) : 30;
        const animSize = 58;

        let state = _activeHitAnims.get(nodeId);
        if (state && state.el && state.el.parentNode) {
          state.idx = 0;
          state.el.style.top = imgCenterY + 'px';
          return;
        }

        const el = document.createElement('img');
        el.style.cssText = 'position:absolute;left:50%;transform:translate(-50%,-50%);pointer-events:none;z-index:45;object-fit:contain;will-change:contents;';
        el.style.top = imgCenterY + 'px';
        el.style.width = animSize + 'px';
        el.style.height = animSize + 'px';
        shipNode.appendChild(el);

        state = { el, idx: 0, timer: null };
        _activeHitAnims.set(nodeId, state);

        function stepPvp() {
          if (state.idx >= 24 || !active) {
            if (state.el.parentNode) state.el.remove();
            _activeHitAnims.delete(nodeId);
            return;
          }
          state.el.src = _hitFrameUrls[state.idx++];
          state.timer = setTimeout(stepPvp, 42);
        }
        stepPvp();
        return;
      }

      const center = getShipCenter(nodeId);
      if (!center || (center.x === 0 && center.y === 0)) return;
      const parent = document.getElementById('battlefield');
      if (!parent) return;

      const animSize = nodeId === 'npc-node' ? 68 : 48;
      const leftPx = Math.round(center.x - animSize * 0.5 + (Math.random() - 0.5) * 16);
      const topPx = Math.round(center.y - animSize * 0.5 + (Math.random() - 0.5) * 16);

      // Aynı hedef üzerinde zaten aktif bir patlama oynuyorsa yeni DOM elementi açma, mevcut olanı başa sar!
      let state = _activeHitAnims.get(nodeId);
      if (state && state.el && state.el.parentNode) {
        state.idx = 0;
        state.el.style.left = leftPx + 'px';
        state.el.style.top = topPx + 'px';
        return;
      }

      const el = document.createElement('img');
      el.style.cssText = 'position:absolute;pointer-events:none;z-index:45;object-fit:contain;will-change:contents;';
      el.style.left = leftPx + 'px';
      el.style.top = topPx + 'px';
      el.style.width = animSize + 'px';
      el.style.height = animSize + 'px';
      parent.appendChild(el);

      state = { el, idx: 0, timer: null };
      _activeHitAnims.set(nodeId, state);

      function step() {
        if (state.idx >= 24 || !active) {
          if (state.el.parentNode) state.el.remove();
          _activeHitAnims.delete(nodeId);
          return;
        }
        state.el.src = _hitFrameUrls[state.idx++];
        state.timer = setTimeout(step, 42);
      }
      step();
    }

    /* Doğal sabit su hattı gemi batırma animasyonu (PvP, NPC, Amiral, Tiamat ve müttefik gemiler)
       - .ship-img'yi kendi boyutunda sabit overflow:hidden su hattı sahnesine alır;
       - Böylece gemi hem konumundan/yönünden (scaleX(-1) dahil) kaymaz,
         hem de alt kesim tam su çizgisinde sabit kalarak yana yatıp suya gömülür. */
    window.triggerShipSink = function(nodeOrId) {
      const node = typeof nodeOrId === 'string' ? document.getElementById(nodeOrId) : nodeOrId;
      if (!node || node.dataset.sinkStarted === '1') return;
      node.dataset.sinkStarted = '1';

      const img = node.querySelector('.ship-img');
      if (img && !img.closest('.sink-stage')) {
        const w = Math.max(40, Math.round(img.offsetWidth || img.getBoundingClientRect().width || 60));
        const h = Math.max(40, Math.round(img.offsetHeight || img.getBoundingClientRect().height || 60));

        const stage = document.createElement('div');
        stage.className = 'sink-stage';
        stage.style.width = w + 'px';
        stage.style.height = h + 'px';

        const clipBox = document.createElement('div');
        clipBox.className = 'sink-clip-box';

        const mover = document.createElement('div');
        mover.className = 'sink-mover' + (node.id === 'npc-node' ? ' tilt-right' : '');

        const waterline = document.createElement('div');
        waterline.className = 'sink-waterline';
        const ripple1 = document.createElement('div');
        ripple1.className = 'sink-ripple r1';
        const ripple2 = document.createElement('div');
        ripple2.className = 'sink-ripple r2';

        img.parentNode.insertBefore(stage, img);
        mover.appendChild(img);
        clipBox.appendChild(mover);
        stage.appendChild(clipBox);
        stage.appendChild(ripple1);
        stage.appendChild(ripple2);
        stage.appendChild(waterline);
      }

      node.classList.add('sinking');
      try { playSound('explosion'); } catch (_) {}
    };

    /* Slot sistemi */
    const DEFAULT_SLOTS = [
      { type: 'ammo', ammo: 1, img: 'assets/items/shop/misketgulle.png', title: 'Grapeshot' },
      { type: 'ammo', ammo: 2, img: 'assets/items/shop/oyukgulle.png', title: 'Hollow Shot' },
      { type: 'ammo', ammo: 3, img: 'assets/items/shop/elitgulle.png', title: 'Elite Shot' },
      { type: 'buff', key: 'barut', img: 'assets/items/shop/barut-fight.png', title: 'Gunpowder' },
      { type: 'buff', key: 'zirh', img: 'assets/items/shop/zirh-fghit.png', title: 'Armor' },
      { type: 'empty' }, { type: 'empty' }, { type: 'empty' }, { type: 'empty' }, { type: 'empty' }
    ];
    let slots;
try { slots = JSON.parse(localStorage.getItem('sp_slot_layout') || 'null'); } catch(e) { slots = null; }
    // Eğer eski, hatalı yerleşim localStorage'da kayıtlıysa veya başlık/görsel eşleşmiyorsa sıfırla/düzelt:
    let isSlotsValid = true;
    if (slots && Array.isArray(slots) && slots.length === 10) {
      slots.forEach(s => {
        if (s && s.img) {
          s.img = s.img.replace('assets/shop/', 'assets/items/shop/');
        }
        if (s && s.type === 'ammo') {
          if (s.ammo === 1 && (!s.title || !s.title.includes('Grape') || !s.img || !s.img.includes('misket'))) isSlotsValid = false;
          if (s.ammo === 2 && (!s.title || !s.title.includes('Hollow') || !s.img || !s.img.includes('oyuk'))) isSlotsValid = false;
          if (s.ammo === 3 && (!s.title || !s.title.includes('Elite') || !s.img || !s.img.includes('elit'))) isSlotsValid = false;
        }
      });
    } else {
      isSlotsValid = false;
    }

    if (!isSlotsValid) {
      slots = null;
      localStorage.removeItem('sp_slot_layout');
    }
    if (!slots) {
      slots = DEFAULT_SLOTS;
    }
    let selectedAmmo = player.ammo;
    function saveSlots() { localStorage.setItem('sp_slot_layout', JSON.stringify(slots)); }
    function formatCompactQty(n) {
      if (n >= 1000000000) return Math.floor(n / 1000000000) + 'B';
      if (n >= 1000000) return Math.floor(n / 1000000) + 'M';
      if (n >= 1000) return Math.floor(n / 1000) + 'K';
      return n.toString();
    }
    function renderSlots() {
      const bar = document.getElementById('ammo-bar');
      bar.innerHTML = '';
      slots.forEach((s, i) => {
        const div = document.createElement('div');
        div.className = 'slot';
        div.dataset.index = i;
        div.dataset.dragged = '0';
        div.title = s.title || '';
        div.style.touchAction = 'none';
        if (s.type !== 'empty') {
          if (s.type === 'ammo' && player.ammo === s.ammo) div.classList.add('sel-ammo');
          if (s.key === 'barut' && player.barut) div.classList.add('sel-buff');
          if (s.key === 'zirh' && player.zirh) div.classList.add('sel-buff');
          if (s.img) {
            let imgSrc = s.img;
            if (!imgSrc.includes('assets/')) imgSrc = 'assets/' + imgSrc;
            div.innerHTML = `<img src="${imgSrc}" draggable="false"/>`;
            let qty = 0;
            if (s.type === 'ammo' && player.ammoQtys) {
              qty = player.ammoQtys[s.ammo] || 0;
            } else if (s.type === 'buff' && player.itemQtys) {
              qty = player.itemQtys[s.key] || 0;
            }
            const b = document.createElement('div');
            const zeroCls = qty === 0 ? ' zero' : '';
            const infCls = qty >= 9000000 ? ' infinite' : '';
            b.className = 'qty' + zeroCls + infCls;
            b.textContent = qty >= 9000000 ? '∞' : formatCompactQty(qty);
            div.appendChild(b);
          }
          div.addEventListener('click', () => {
            if (div.dataset.dragged === '1') { div.dataset.dragged = '0'; return; }
            if (s.type === 'ammo') { 
              selectedAmmo = s.ammo; 
              player.ammo = s.ammo; 
              localStorage.setItem('sp_selected_ammo', s.ammo);
            }
            else if (s.type === 'buff') {
              const qty = player.itemQtys ? (player.itemQtys[s.key] || 0) : 0;
              if (qty <= 0) {
                // Miktar sıfırsa aktif edilmesine izin verilmez!
                player[s.key] = false;
                localStorage.setItem('sp_use_' + s.key, 'false');
                renderSlots();
                return;
              }
              if (s.key === 'barut') {
                player.barut = !player.barut;
                localStorage.setItem('sp_use_barut', player.barut);
              }
              if (s.key === 'zirh') {
                player.zirh = !player.zirh;
                localStorage.setItem('sp_use_zirh', player.zirh);
              }
            }
            renderSlots();
          });
        }
        div.addEventListener('pointerdown', (e) => {
          const fromIdx = parseInt(div.dataset.index);
          div.setPointerCapture(e.pointerId);
          let moved = false;
          function onMove(ev) { moved = true; const over = document.elementFromPoint(ev.clientX, ev.clientY); const os2 = over && over.closest('#ammo-bar .slot[data-index]'); document.querySelectorAll('#ammo-bar .slot').forEach(s2 => s2.classList.remove('drag-over')); if (os2 && os2 !== div) os2.classList.add('drag-over'); }
          function onUp(ev) { div.removeEventListener('pointermove', onMove); div.removeEventListener('pointerup', onUp); document.querySelectorAll('#ammo-bar .slot').forEach(s2 => s2.classList.remove('drag-over')); if (!moved) return; const over = document.elementFromPoint(ev.clientX, ev.clientY); const os2 = over && over.closest('#ammo-bar .slot[data-index]'); if (os2 && os2 !== div) { const toIdx = parseInt(os2.dataset.index);[slots[fromIdx], slots[toIdx]] = [slots[toIdx], slots[fromIdx]]; saveSlots(); renderSlots(); div.dataset.dragged = '1'; } }
          div.addEventListener('pointermove', onMove);
          div.addEventListener('pointerup', onUp);
        });
        bar.appendChild(div);
      });
    }
    renderSlots();

    /* Combat API */
    const ORIGIN = window.__API_URL__ || window.location.origin;
    var ATTACK_API_URL = ORIGIN + '/api/combat';
    const SHARED_API_URL = ORIGIN + '/api/combat';
    const token = localStorage.getItem('sp_token');
    if (!token) goTo('index.html');

    let attackInterval;
    let lastPlayerAttack = 0;
    let _attackInFlight = false;
    let bossSocket = null;
    let bossPollInterval = null;

    // ── MOBİL OPTİMİZASYON: Page Visibility API ──
    // Uygulama arka plana geçtiğinde (ekran kilitlendiğinde veya başka uygulamaya geçildiğinde)
    // gereksiz CPU ve batarya tüketimini önlemek için döngüleri durdurur.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (attackInterval) { clearInterval(attackInterval); attackInterval = null; }
        // Animasyonlar requestAnimationFrame olduğu için zaten tarayıcı tarafından yavaşlatılır
      } else if (document.visibilityState === 'visible' && active) {
        // Geri gelindiğinde savaşı devam ettir (Sunucudan güncel durumu çekerek)
        const visOverlay = document.getElementById('disconnect-overlay');
        if (!visOverlay || !visOverlay.classList.contains('show')) {
          if (!attackInterval) attackInterval = setInterval(doAttack, player.cooldownMs || 4000);
        }
      }
    });
    
    // Kendi kendini onaran watchdog — eğer attackInterval kaybolursa yeniden başlat
    // (overlay görünürken retry devam ediyordur, karışma)
    setInterval(() => {
      if (active && !attackInterval) {
        const overlay = document.getElementById('disconnect-overlay');
        if (!overlay || !overlay.classList.contains('show')) {
          attackInterval = setInterval(doAttack, player.cooldownMs || 4000);
        }
      }
    }, 5000);
    
    // Boss etrafındaki güvenli iç deniz alanı (asla ekran dışına taşmaz, çok oyuncu varsa üst üste kümelenebilir)
    // Merkez bazlı (translateX(-50%)) olduğu için left %22..%76 aralığı en dar telefonda bile sağdan/soldan taşmaz.
    const ALLY_SAFE_ZONES = [
      { leftPct: 46, bottomPx: 105 },
      { leftPct: 68, bottomPx: 112 },
      { leftPct: 30, bottomPx: 195 },
      { leftPct: 52, bottomPx: 185 },
      { leftPct: 73, bottomPx: 195 },
      { leftPct: 24, bottomPx: 275 },
      { leftPct: 44, bottomPx: 265 },
      { leftPct: 64, bottomPx: 270 },
      { leftPct: 36, bottomPx: 145 },
      { leftPct: 58, bottomPx: 148 },
      { leftPct: 28, bottomPx: 235 },
      { leftPct: 62, bottomPx: 232 }
    ];

    function getSafeAllyPosition(pid, idx) {
      const numId = parseInt(pid) || (idx + 1);
      const base = ALLY_SAFE_ZONES[idx % ALLY_SAFE_ZONES.length];
      // Çok sayıda oyuncu aynı bölgeye denk geldiğinde hafif kaydırarak üst üste/yan yana doğal kümele, ama güvenli sınırı asla aşma
      const jitterX = ((numId * 17 + idx * 7) % 11) - 5; // -5% .. +5%
      const jitterY = ((numId * 23 + idx * 13) % 25) - 12; // -12px .. +12px
      const safeLeftPct = Math.max(22, Math.min(75, base.leftPct + jitterX));
      const safeBottomPx = Math.max(100, Math.min(305, base.bottomPx + jitterY));
      return {
        left: safeLeftPct + '%',
        bottom: safeBottomPx + 'px'
      };
    }

    function getAllyShipBattleImg(row) {
      const hpPct = row.max_hp > 0 ? (row.current_hp / row.max_hp) * 100 : 100;
      const targetFrame = hpPct <= 50 ? '11.png' : '3.png';
      if (row.active_design) {
        const designFolder = row.active_design === 'kristal_queen' ? 'kristalquen' : row.active_design;
        return `assets/items/shop/${designFolder}/${targetFrame}`;
      }
      const cleanLvl = (row.ship_level >= 1 && row.ship_level <= 10) ? row.ship_level : (row.ship_level > 10 ? 10 : 0);
      const visLvl = row.visual_ship_level != null ? parseInt(row.visual_ship_level) : null;
      const displayLvl = (visLvl != null && visLvl >= 0 && visLvl <= 10) ? visLvl : cleanLvl;
      return displayLvl > 0
        ? `assets/ships/elitship/elit${displayLvl}/images/${targetFrame}`
        : `assets/ships/elitship/default/${targetFrame}`;
    }

    function renderSurroundingAllyShips(leaderboard) {
      const layer = document.getElementById('boss-allies-layer');
      if (!layer || !Array.isArray(leaderboard)) return;

      // Kendimiz hariç, hayatta olan (current_hp > 0) tüm diğer oyuncuları al (üst üste binebilirler)
      const others = leaderboard
        .filter(r => r && r.username !== player.name && parseInt(r.current_hp) > 0)
        .slice(0, 24);

      const activeIds = new Set();

      others.forEach((row, idx) => {
        const pid = row.player_id || row.username;
        const nodeId = `ally-node-${pid}`;
        activeIds.add(nodeId);

        const pos = getSafeAllyPosition(pid, idx);
        const curHp = Math.max(0, parseInt(row.current_hp) || 0);
        const maxHp = Math.max(1, parseInt(row.max_hp) || 10000);
        const hpPct = Math.max(0, Math.min(100, (curHp / maxHp) * 100));
        const imgSrc = getAllyShipBattleImg(row);
        const rankBadge = row.rankBadge || 13;
        const pvpRankBadge = row.pvpRankBadge || null;

        let node = document.getElementById(nodeId);
        if (!node || node.dataset.sinking === '1') {
          if (node) node.remove();
          node = document.createElement('div');
          node.id = nodeId;
          // Bizim gemimizle birebir aynı yapı (.ship-wrap + .ship-info)
          node.className = 'ship-wrap ally-ship-wrap';
          node.style.left = pos.left;
          node.style.bottom = pos.bottom;
          node.innerHTML = `
            <img class="ship-img" src="${imgSrc}" alt="Gemi" />
            <div class="ship-info">
              <div class="name-row">
                <img class="rank-icon ally-rank-left" src="assets/ui/rank/rank${rankBadge}.png" alt="" />
                <div class="ship-name"></div>
                <img class="rank-icon right ally-rank-right ${pvpRankBadge ? '' : 'hidden'}" src="${pvpRankBadge ? 'assets/ui/pvp-badges/' + pvpRankBadge + '.png' : ''}" alt="" />
              </div>
              <div class="ship-pid">#ID:${row.player_id || '—'}</div>
              <div class="hp-bg">
                <div class="hp-fill"></div>
              </div>
              <div class="hp-txt"></div>
            </div>
          `;
          layer.appendChild(node);
        }

        const imgEl = node.querySelector('.ship-img');
        if (imgEl && !imgEl.src.endsWith(imgSrc)) {
          imgEl.src = imgSrc;
        }
        const rankLeftEl = node.querySelector('.ally-rank-left');
        if (rankLeftEl) {
          const rSrc = `assets/ui/rank/rank${rankBadge}.png`;
          if (!rankLeftEl.src.endsWith(rSrc)) rankLeftEl.src = rSrc;
        }
        const rankRightEl = node.querySelector('.ally-rank-right');
        if (rankRightEl) {
          if (pvpRankBadge) {
            const pSrc = `assets/ui/pvp-badges/${pvpRankBadge}.png`;
            if (!rankRightEl.src.endsWith(pSrc)) rankRightEl.src = pSrc;
            rankRightEl.classList.remove('hidden');
          } else {
            rankRightEl.classList.add('hidden');
          }
        }
        const nameEl = node.querySelector('.ship-name');
        if (nameEl) nameEl.textContent = row.username;
        const pidEl = node.querySelector('.ship-pid');
        if (pidEl) pidEl.textContent = `#ID:${row.player_id || '—'}`;
        const fillEl = node.querySelector('.hp-fill');
        if (fillEl) {
          fillEl.style.width = hpPct + '%';
          fillEl.style.background = hpColor(hpPct);
        }
        const hpTxtEl = node.querySelector('.hp-txt');
        if (hpTxtEl) {
          hpTxtEl.textContent = fmt(Math.ceil(curHp)) + ' / ' + fmt(maxHp);
        }
      });

      // Batan veya savaştan çıkan gemileri batma (.sinking) animasyonuyla sahneden kaldır
      Array.from(layer.children).forEach(child => {
        if (!activeIds.has(child.id) && child.dataset.sinking !== '1') {
          child.dataset.sinking = '1';
          const fillEl = child.querySelector('.hp-fill');
          if (fillEl) fillEl.style.width = '0%';
          const hpTxtEl = child.querySelector('.hp-txt');
          if (hpTxtEl && hpTxtEl.textContent.includes('/')) {
            hpTxtEl.textContent = '0 / ' + hpTxtEl.textContent.split('/')[1].trim();
          }
          if (typeof triggerShipSink === 'function') triggerShipSink(child);
          else child.classList.add('sinking');
          setTimeout(() => { if (child.parentNode) child.remove(); }, 1850);
        }
      });
    }

    function animateSingleAllyAttack(atk) {
      if (!atk || !active) return;
      // Kendi saldırımızı zaten doAttack() çiziyor, tekrar çizme
      if (atk.attackerName === player.name) return;

      const allyNodeId = `ally-node-${atk.attackerId || atk.attackerName}`;
      const allyEl = document.getElementById(allyNodeId);
      if (!allyEl) return;

      const TRAVEL_MS = 1620;
      const ammoType = atk.ammoId || 2;
      const shots = ammoType === 1 ? 4 : ammoType === 2 ? 5 : 3;
      fireSalvo(allyNodeId, 'npc-node', ammoType, shots, 80);

      if (atk.damage > 0) {
        const allyIcon = atk.useBarut
          ? '<span style="display:inline-flex;align-items:center;gap:3px;"><img src="assets/items/shop/barut-fight.png" style="width:24px;height:24px;object-fit:contain;"></span>'
          : null;
        setTimeout(() => {
          if (!active) return;
          spawnDmg('npc-node', atk.damage, '#ff4757', allyIcon);
          playHitAnim('npc-node');
        }, TRAVEL_MS);
      }
    }

    function animateIndependentBossShot(shot) {
      if (!shot || !active || !shot.bossDamage) return;
      const TRAVEL_MS = 1620;
      const isSelfTarget = shot.targetHitName === player.name;
      const targetNodeId = isSelfTarget ? 'player-node' : `ally-node-${shot.targetHitId}`;
      const targetEl = document.getElementById(targetNodeId);
      if (!targetEl) return;

      const bossAmmo = isTiamat ? 5 : 1;
      const bossShots = isTiamat ? 5 : 1;
      const bossDelay = isTiamat ? 55 : 0;
      fireSalvo('npc-node', targetNodeId, bossAmmo, bossShots, bossDelay);

      const hitDelay = isTiamat ? 1050 : TRAVEL_MS;
      setTimeout(() => {
        if (!active || !document.getElementById(targetNodeId)) return;
        spawnDmg(targetNodeId, shot.bossDamage, '#ff4757', null);
        playHitAnim(targetNodeId);
        if (isSelfTarget) {
          if (shot.targetNewHp !== undefined) {
            player.hp = Math.max(0, shot.targetNewHp);
          } else {
            player.hp = Math.max(0, player.hp - shot.bossDamage);
          }
          refreshHP();
          if (player.hp <= 0 && active) {
            clearInterval(attackInterval);
            endFight(false, null, false, null, 0);
          }
        }
      }, hitDelay);
    }

    function renderAdmiralLeaderboard(data) {
      npc.hp = data.bossHp;
      npc.maxHp = data.bossMaxHp;
      refreshHP();

      const listEl = document.getElementById('admiral-leaderboard-list');
      if (listEl && data.leaderboard) {
        renderSurroundingAllyShips(data.leaderboard);
        listEl.innerHTML = '';
        data.leaderboard.slice(0, 30).forEach((row, idx) => {
          const isSelf = row.username === player.name;
          let shipIcon;
          if (row.active_design) {
            const designFolder = row.active_design === 'kristal_queen' ? 'kristalquen' : row.active_design;
            shipIcon = `assets/items/shop/${designFolder}/7.png`;
          } else {
            const cleanLvl = (row.ship_level >= 1 && row.ship_level <= 10) ? row.ship_level : (row.ship_level > 10 ? 10 : 0);
            const visLvl = row.visual_ship_level != null ? parseInt(row.visual_ship_level) : null;
            const displayLvl = (visLvl != null && visLvl >= 0 && visLvl <= 10) ? visLvl : cleanLvl;
            shipIcon = displayLvl > 0 
              ? `assets/ships/elitship/elit${displayLvl}/images/7.png` 
              : `assets/ships/elitship/default/7.png`;
          }
          
          const hpPct = Math.max(0, Math.min(100, (row.current_hp / row.max_hp) * 100));
          
          const rowHtml = `
            <div style="display: flex; align-items: center; gap: 8px; position: relative; padding: 5px 8px; border-radius: 6px; ${isSelf ? 'background: rgba(122, 74, 24, 0.45); border: 1.5px solid #d4af37;' : 'background: rgba(0, 0, 0, 0.55); border: 1.5px solid rgba(122, 74, 24, 0.5);'}">
              <span style="font-family: 'Cinzel', serif; font-size: 0.85rem; font-weight: 900; color: ${idx === 0 ? '#ffd700' : idx === 1 ? '#c0c0c0' : idx === 2 ? '#cd7f32' : '#d2b48c'}; width: 14px; text-align: center; text-shadow: 1px 1px 2px #000;">${idx + 1}</span>
              <img src="${shipIcon}" style="width: 26px; height: 26px; object-fit: contain; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.6));" />
              <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px;">
                <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
                  <span style="font-family: 'Inter', sans-serif; font-size: 0.68rem; font-weight: 700; color: ${isSelf ? '#ffd700' : '#fff'}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100px; text-shadow: 1px 1px 2px #000;">${row.username}</span>
                  <span style="font-family: 'Inter', sans-serif; font-size: 0.65rem; font-weight: 800; color: #ffd700; text-shadow: 1px 1px 2px #000;">${fmt(row.damage_dealt)}</span>
                </div>
                <div style="width: 100%; height: 4px; background: rgba(0, 0, 0, 0.85); border-radius: 2px; overflow: hidden; box-shadow: inset 0 1px 2px rgba(0,0,0,0.85);">
                  <div style="width: ${hpPct}%; height: 100%; background: ${hpPct > 50 ? '#2e7d32' : hpPct > 20 ? '#f57f17' : '#c62828'}; transition: width 0.3s ease;"></div>
                </div>
              </div>
            </div>
          `;
          listEl.insertAdjacentHTML('beforeend', rowHtml);
        });
      }

      // Diğer gerçek oyuncuların veya botların kendi top dolum süresine göre yaptığı tüm atışları canlandır
      if (data.lastAttack) {
        animateSingleAllyAttack(data.lastAttack);
      }
      if (Array.isArray(data.botAttacks) && data.botAttacks.length > 0) {
        data.botAttacks.forEach((bAtk, i) => {
          setTimeout(() => animateSingleAllyAttack(bAtk), i * 180);
        });
      }
      // Amiral / Tiamat'ın kendi 2.5sn atış süresine göre rastgele bir gemiye yaptığı atışı canlandır
      if (data.bossShot) {
        animateIndependentBossShot(data.bossShot);
      }
      
      if (data.bossHp <= 0 && active) {
        active = false;
        clearInterval(attackInterval);
        endFight(true, { gold: 0, pearl: 0, xp: 0 });
      }
    }

    async function fetchAdmiralStatus() {
      try {
        const statusEndpoint = isTiamat ? 'tiamat-status' : 'admiral-status';
        const res = await fetch(`${SHARED_API_URL}/${statusEndpoint}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        
        if (data.spawned) {
          renderAdmiralLeaderboard(data);
        } else if (active) {
          active = false;
          clearInterval(attackInterval);
          npc.hp = 0;
          refreshHP();
          endFight(true, { gold: 0, pearl: 0, xp: 0 });
        }
      } catch(e) {
        logError('fight-shared:fetchAdmiral', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }
    }

    function startAdmiralStatusTracking() {
      fetchAdmiralStatus();
      if (bossSocket && bossSocket.connected) return;
      bossSocket = io(ORIGIN, {
        auth: { token }
      });
      bossSocket.on('connect', () => {
        const room = isTiamat ? 0 : (parseInt(localStorage.getItem('sp_current_map')) || 1);
        bossSocket.emit('join:boss', room);
      });
      bossSocket.on('boss:hpUpdate', (data) => {
        renderAdmiralLeaderboard(data);
      });
      bossSocket.on('connect_error', function(err) {
        console.error('[Socket] Admiral connect error:', err ? err.message : 'unknown');
      });
      bossSocket.on('error', function(err) {
        console.error('[Socket] Admiral error:', err ? err.message : 'unknown');
      });
      if (bossPollInterval) clearInterval(bossPollInterval);
      bossPollInterval = setInterval(fetchAdmiralStatus, 5000);
    }

    let isLeaderboardCollapsed = false;
    function toggleAdmiralLeaderboard() {
      const panel = document.getElementById('admiral-leaderboard');
      const toggleBtn = document.getElementById('admiral-leaderboard-toggle');
      if (!panel || !toggleBtn) return;
      
      isLeaderboardCollapsed = !isLeaderboardCollapsed;
      if (isLeaderboardCollapsed) {
        panel.style.transform = 'translateX(-245px)';
        toggleBtn.innerHTML = '▶';
        toggleBtn.style.boxShadow = '5px 0 15px rgba(255, 215, 0, 0.35)';
      } else {
        panel.style.transform = 'translateX(0)';
        toggleBtn.innerHTML = '◀';
        toggleBtn.style.boxShadow = '5px 0 10px rgba(0,0,0,0.5)';
      }
    }

    function setupIsland(type) {
      const island = document.getElementById('island-bg');
      if (!island) return;

      // Özel arkaplanlar (boss/tower/tiamat)
      if (typeof type === 'string') {
        const specialBgs = {
          tiamat: { src: 'assets/effects/island/tiamat.png', top: '15px', left: '50%', w: '200px', translateX: '-50%' },
          tower: { src: 'assets/effects/island/tower.png', top: '300px', left: '30px', w: '190px' },
          weeklyboss: { src: 'assets/effects/island/weeklyboss.png', bottom: '90px', right: '5px', w: '100px' }
        };
        const cfg = specialBgs[type];
        if (cfg) {
          island.src = cfg.src;
          island.style.display = 'block';
          island.style.top = 'auto'; island.style.bottom = 'auto';
          island.style.left = 'auto'; island.style.right = 'auto';
          island.style.transform = 'none';
          if (cfg.top) island.style.top = cfg.top;
          if (cfg.bottom) island.style.bottom = cfg.bottom;
          if (cfg.left) island.style.left = cfg.left;
          if (cfg.right) island.style.right = cfg.right;
          island.style.width = cfg.w;
          if (cfg.translateX) island.style.transform = 'translateX(' + cfg.translateX + ')';
        } else {
          island.style.display = 'none';
        }
        return;
      }

      // Normal harita adaları (sayısal)
      const mapLvl = type;
      const islandFiles = {
        1: 'assets/effects/island/images/ada-01.png',
        2: 'assets/effects/island/images/ada-11.png',
        3: 'assets/effects/island/images/ada-03.png',
        4: 'assets/effects/island/images/ada-16.png',
        5: 'assets/effects/island/images/ada-05.png',
        6: 'assets/effects/island/images/ada-13.png',
        7: 'assets/effects/island/images/ada-02.png',
        8: 'assets/effects/island/images/ada-15.png',
        9: 'assets/effects/island/images/ada-09.png',
        10: 'assets/effects/island/images/ada-10.png'
      };
      
      const file = islandFiles[mapLvl];
      if (file) {
        island.src = file;
        island.style.display = 'block';
        
        island.style.top = 'auto';
        island.style.bottom = 'auto';
        island.style.left = 'auto';
        island.style.right = 'auto';
        island.style.transform = 'none';
        
        const mapPositions = {
          1: { top: '10px', left: '5px', w: '100px' },
          2: { top: '50px', left: '5px', w: '150px' },
          3: { top: '10px', left: '5px', w: '100px' },
          4: { top: '60px', left: '5px', w: '150px' },
          5: { top: '10px', left: '5px', w: '100px' },
          6: { top: '70px', left: '5px', w: '150px' },
          7: { top: '10px', left: '5px', w: '100px' },
          8: { top: '50px', left: '5px', w: '150px' },
          9: { top: '10px', left: '5px', w: '100px' },
          10: { top: '60px', left: '5px', w: '100px' }
        };
        const pos = mapPositions[mapLvl];
        if (pos) {
          if (pos.top) island.style.top = pos.top;
          if (pos.bottom) island.style.bottom = pos.bottom;
          if (pos.left) island.style.left = pos.left;
          if (pos.right) island.style.right = pos.right;
          island.style.width = pos.w;
        }
      } else {
        island.style.display = 'none';
      }
    }

    function setupWarBg() {
      const WAR_IMAGES = [
        'assets/effects/island/war-1.png',
        'assets/effects/island/war-2.png',
        'assets/effects/island/war-3.png'
      ];
      // Her savaşta random 2/3 seç
      const shuffled = [...WAR_IMAGES].sort(() => Math.random() - 0.5);
      const tlImg = document.getElementById('war-bg-tl');
      const brImg = document.getElementById('war-bg-br');
      if (tlImg) { tlImg.src = shuffled[0]; tlImg.style.display = 'block'; }
      if (brImg) { brImg.src = shuffled[1]; brImg.style.display = 'block'; }
    }

    function handleReturn() {
      window.isTiamatFight = false;
      window.removeEventListener('resize', resizeCanvas);
      localStorage.removeItem('sp_combat_is_tower');
      localStorage.removeItem('sp_combat_tower_id');
      localStorage.removeItem('sp_combat_is_weekly_boss');
      localStorage.removeItem('sp_combat_is_tiamat');
      localStorage.removeItem('sp_combat_is_pvp');
      localStorage.removeItem('sp_boss_dmg_dealt');
      // Güvenlik: Sunucudaki active_fights satırını temizle
      fetch(`${SHARED_API_URL}/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, 'X-Requested-With': 'XMLHttpRequest' }
      }).catch(e => {
        logError('fight-shared:end', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }).finally(() => { sessionStorage.setItem('sp_navigating','1'); window.location.replace('map.html'); });
    }

    async function doAttack() {
      if (!active) return;
      const now = Date.now();
      const cd = player.cooldownMs || 4000;
      const playerReady = now - lastPlayerAttack >= cd - 100;
      if (!playerReady) return;
      if (_attackInFlight) return;
      _attackInFlight = true;
      lastPlayerAttack = now;
      try {
        const payload = {
          ammoId: player.ammo,
          useBarut: player.barut,
          useZirh: player.zirh
        };
        const ac = new AbortController();
        const timeoutId = setTimeout(() => ac.abort(), 30000);
        const res = await fetch(`${ATTACK_API_URL}/attack`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/json, text/plain, */*',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify(payload),
          signal: ac.signal
        });
        clearTimeout(timeoutId);
        if (res.headers && res.headers.get('content-type') && res.headers.get('content-type').includes('text/html')) {
          throw new Error('Cloudflare blocked request (HTML response)');
        }
        const data = await res.json();
        if (!res.ok) {
          if (data.error === 'No active fight') {
            active = false;
            clearInterval(attackInterval);
          } else if (data.error && data.error.includes('sunk')) {
            clearInterval(attackInterval);
            endFight(false, null, false, null, 0, data.error);
            return;
          } else {
            console.error('[ATTACK 429]', data.error || JSON.stringify(data));
          }
          return;
        }
        if (res.ok) {

          if (isWeeklyBoss && data.weeklyBossDamageDealt !== undefined) {
            localStorage.setItem('sp_boss_dmg_dealt', data.weeklyBossDamageDealt);
          }
          // Sunucudan dönen yeni can değerlerini geçici değişkenlerde sakla
          const nextPlayerHp = data.playerHp;
          const nextNpcHp = data.npcHp;
          if (data.npcMaxHp) npc.maxHp = data.npcMaxHp;

          const isPvpMode = !!(npc && npc.isPvP);
          const TRAVEL_MS = isPvpMode ? 700 : 1620; // PvP'de 650ms seri uçuşla tam senkronize, PvE'de 1500ms uçuşla senkronize
          const COUNTER_DELAY_MS = isPvpMode ? 380 : 600;

          // t=0: Oyuncu ateşler (Sadece seçili gülle envanterde varsa atış yapılır!)
          const hasAmmo = data.consumed && data.consumed.ammo > 0;
          const hasDmg = data.playerDamage > 0;
          if (hasAmmo) {
            flash('player');
            const ammoCount = player.ammo === 1 ? 4 : player.ammo === 2 ? 5 : 3;
            fireSalvo('player-node', 'npc-node', player.ammo, ammoCount, isPvpMode ? 55 : 80);
          }

          // Oyuncu güllesi NPC'ye çarptığı an (t = TRAVEL_MS) - Sadece atış yapıldıysa hasar efekti tetiklenir
          const isBarutUsed = data.consumed && data.consumed.barut > 0;
          const isNpcZirhUsed = data.opponentConsumed && data.opponentConsumed.zirh > 0;
          const shouldShowDmg = (hasDmg || data.state === 'won' || data.state === 'lost') && (hasAmmo || hasDmg);
          if (shouldShowDmg) {
            let pIcons = '';
            if (isBarutUsed) pIcons += '<img src="assets/items/shop/barut-fight.png" style="width:24px;height:24px;object-fit:contain;">';
            if (isNpcZirhUsed) pIcons += '<img src="assets/items/shop/zirh-fghit.png" style="width:24px;height:24px;object-fit:contain;">';
            const pIcon = pIcons ? '<span style="display:inline-flex;align-items:center;gap:3px;">' + pIcons + '</span>' : null;
            setTimeout(() => {
              if (!active) return;
              const dmg = data.playerDamage;
              npc.hp = nextNpcHp; // Yeni canı darbe anında uygula!
              if (dmg > 0) {
                spawnDmg('npc-node', dmg, '#ff4757', pIcon);
                playHitAnim('npc-node');
              }
              refreshHP(); // HP barı düşer, sails (yelken) düşme kontrolü tam bu saniye gerçekleşir!
            }, TRAVEL_MS);
          } else {
            // Atış yapılmadıysa sessizce canları eşitle
            setTimeout(() => {
              if (!active) return;
              npc.hp = nextNpcHp;
              refreshHP();
            }, TRAVEL_MS);
          }

          // t=COUNTER_DELAY_MS: NPC/Rakip karşı ateş açar
          const isAdmiral = npc.name && npc.name.toLowerCase().includes('admiral');
          const isDataTiamat = data.isTiamat || isTiamat;
          if (isDataTiamat) window.isTiamatFight = true;
          const isGlobalBoss = isAdmiral || isDataTiamat;
          const shouldNpcAttackPlayer = data.npcDamage && data.npcDamage > 0;

          if (shouldNpcAttackPlayer) {
            setTimeout(() => {
              if (!active) return;
              flash('npc');
              const npcAmmoType = isWeeklyBoss ? 4 : (data.opponentConsumed && data.opponentConsumed.ammoId ? data.opponentConsumed.ammoId : (isDataTiamat ? 5 : 1));
              const npcShots = isWeeklyBoss ? 3 : (isDataTiamat ? 5 : (isPvpMode ? (npcAmmoType === 1 ? 4 : npcAmmoType === 2 ? 5 : 3) : 1));
              const npcShotDelay = isWeeklyBoss ? 180 : (isDataTiamat ? 55 : (isPvpMode ? 55 : 0));
              fireSalvo('npc-node', 'player-node', npcAmmoType, npcShots, npcShotDelay);

              // NPC güllesi oyuncuya çarptığı an (t = COUNTER_DELAY_MS + TRAVEL_MS)
              const isZirhUsed = data.consumed && data.consumed.zirh > 0;
              const isNpcBarutUsed = data.opponentConsumed && data.opponentConsumed.barut > 0;
              let nIcons = '';
              if (isNpcBarutUsed) nIcons += '<img src="assets/items/shop/barut-fight.png" style="width:24px;height:24px;object-fit:contain;">';
              if (isZirhUsed) nIcons += '<img src="assets/items/shop/zirh-fghit.png" style="width:24px;height:24px;object-fit:contain;">';
              const nIcon = nIcons ? '<span style="display:inline-flex;align-items:center;gap:3px;">' + nIcons + '</span>' : null;
              
              // Tiamat alev püskürmesi için hasar yansıtma zamanını alevlerin ilk çarptığı ana (1050ms) göre ayarlayalım
              const hitDelay = isDataTiamat ? 1050 : TRAVEL_MS;
              
              setTimeout(() => {
                if (!active) return;
                player.hp = nextPlayerHp; // Yeni canı darbe anında uygula!
                if (data.npcDamage) { spawnDmg('player-node', data.npcDamage, '#ff4757', nIcon, isNpcBarutUsed); playHitAnim('player-node'); }
                refreshHP(); // HP barı darbe anında düşer!
              }, hitDelay);
            }, COUNTER_DELAY_MS);
          } else {
            // Eğer boss bu turda rastgele hedef olarak başka bir oyuncuyu/botu seçtiyse, boss'un o gemiye saldırısını göster!
            if (isGlobalBoss && data.targetHitId && data.targetHit !== player.name && data.bossDamageToTarget > 0) {
              const otherTargetNodeId = `ally-node-${data.targetHitId}`;
              setTimeout(() => {
                if (!active || !document.getElementById(otherTargetNodeId)) return;
                const bossAmmo = isDataTiamat ? 5 : 1;
                const bossShots = isDataTiamat ? 5 : 1;
                const bossDelay = isDataTiamat ? 55 : 0;
                fireSalvo('npc-node', otherTargetNodeId, bossAmmo, bossShots, bossDelay);
                const hitDelay = isDataTiamat ? 1050 : TRAVEL_MS;
                setTimeout(() => {
                  if (!active || !document.getElementById(otherTargetNodeId)) return;
                  spawnDmg(otherTargetNodeId, data.bossDamageToTarget, '#ff4757', null);
                  playHitAnim(otherTargetNodeId);
                }, hitDelay);
              }, COUNTER_DELAY_MS);
            }
            // Sessizce canları senkronize et
            const silentDelay = isDataTiamat ? (COUNTER_DELAY_MS + 1050) : (COUNTER_DELAY_MS + TRAVEL_MS);
            setTimeout(() => {
              if (!active) return;
              player.hp = nextPlayerHp;
              refreshHP();
            }, silentDelay);
          }

          // Savaş bitti kontrollerini son darbeden hemen sonraya kilitle (0 HP ile boşta dolaşma olmaz)
          const totalDelay = (data.state === 'won' && !shouldNpcAttackPlayer)
            ? (TRAVEL_MS + 140)
            : (isDataTiamat ? (COUNTER_DELAY_MS + 1050 + 200) : (COUNTER_DELAY_MS + TRAVEL_MS + 160));
          setTimeout(() => {
            if (data.state === 'won') { endFight(true, data.rewards, data.leveledUp, data.newLevel, data.playerHp, data.note); clearInterval(attackInterval); }
            else if (data.state === 'lost') { endFight(false, data.rewards, false, null, data.playerHp, data.note); clearInterval(attackInterval); }
            else if (data.state === 'boss_defeated') { endFight(false, null, false, null, data.playerHp, data.message || 'This boss has already been defeated!'); clearInterval(attackInterval); }
          }, totalDelay);

          if (data.consumed) {
            if (data.consumed.ammo > 0 && player.ammoQtys && player.ammoQtys[player.ammo]) {
              player.ammoQtys[player.ammo] = Math.max(0, player.ammoQtys[player.ammo] - data.consumed.ammo);
            }
            if (player.itemQtys) {
              if (data.consumed.barut > 0 && player.itemQtys['barut']) {
                player.itemQtys['barut'] = Math.max(0, player.itemQtys['barut'] - data.consumed.barut);
              }
              if (data.consumed.zirh > 0 && player.itemQtys['zirh']) {
                player.itemQtys['zirh'] = Math.max(0, player.itemQtys['zirh'] - data.consumed.zirh);
              }
              
              // Eğer dövüş esnasında tükenirse hemen pasife al
              if (player.itemQtys['barut'] === 0 && player.barut) {
                player.barut = false;
                localStorage.setItem('sp_use_barut', 'false');
              }
              if (player.itemQtys['zirh'] === 0 && player.zirh) {
                player.zirh = false;
                localStorage.setItem('sp_use_zirh', 'false');
              }
            }
            if (typeof renderSlots === 'function') renderSlots();
          }
        }
      } catch (e) {
        logError('fight-shared:attack', e);
        if (!active) return;
        const overlay = document.getElementById('disconnect-overlay');
        if (overlay && !overlay.classList.contains('show')) {
          overlay.classList.add('show');
          clearInterval(attackInterval);
          attackInterval = null;
          let retryCount = 0;
          let _429Count = 0; // 429 için ayrı sayaç (exponential backoff)
          const maxRetries = 10;
          const retry = () => {
            if (retryCount >= maxRetries) {
              attackInterval = null;
              overlay.querySelector('button')?.removeAttribute('disabled');
              document.getElementById('disconnect-sub').textContent = t('disconnect_failed');
              return;
            }
            retryCount++;
            // doAttack'in kendi fetch'iyle yarışmamak için _attackInFlight'ı al
            if (_attackInFlight) {
              setTimeout(retry, 3000);
              return;
            }
            _attackInFlight = true;
            const retryAc = new AbortController();
            const retryTimeoutId = setTimeout(() => retryAc.abort(), 30000);
            fetch(`${ATTACK_API_URL}/attack`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json, text/plain, */*',
                'X-Requested-With': 'XMLHttpRequest'
              },
              body: JSON.stringify({ ammoId: player.ammo, useBarut: player.barut, useZirh: player.zirh }),
              signal: retryAc.signal
            }).then(async r => {
              clearTimeout(retryTimeoutId);
              _attackInFlight = false;
              if (r.ok || r.status === 400) {
                _429Count = 0; // başarılı yanıt, sayaç sıfırla
                overlay.classList.remove('show');
                document.getElementById('disconnect-sub').textContent = t('disconnect_sub');
                if (!attackInterval) {
                  attackInterval = setInterval(doAttack, player.cooldownMs || 4000);
                }
              } else if (r.headers && r.headers.get('content-type') && r.headers.get('content-type').includes('text/html')) {
                console.error('[RETRY CLOUDFLARE] HTML response — Cloudflare blocking request.');
                _attackInFlight = false;
                const delay = Math.min(3000 * Math.pow(2, _429Count), 24000);
                setTimeout(retry, delay);
              } else {
                const body = await r.json().catch(() => ({}));
                console.error('[RETRY 429]', body);
                _429Count++;
                const delay = Math.min(3000 * Math.pow(2, _429Count - 1), 24000);
                setTimeout(retry, delay);
              }
            }).catch(() => {
              clearTimeout(retryTimeoutId);
              _attackInFlight = false;
              setTimeout(retry, 3000);
            });
          };
          overlay.querySelector('button')?.setAttribute('disabled', 'disabled');
          document.getElementById('disconnect-sub').textContent = t('disconnect_retrying');
          setTimeout(retry, 3000);
        }
      } finally {
        // safety: if doAttack returns normally (non-error path), the finally runs before the next interval fires.
        // if catch handled a network error, the retry chain starts a NEW interval + flag was already cleared here.
        // in any case, _attackInFlight is always cleared so the next interval call can proceed.
        _attackInFlight = false;
      }
    }

    (function () {
      const cfg = [
        { p: 'assets/effects/DefineSprite_19_bird', f: 9, t: 'bird' },
        { p: 'assets/effects/DefineSprite_31_albatross', f: 15, t: 'bird' },
        { p: 'assets/effects/DefineSprite_27_dolphin4', f: 13, t: 'fish' },
        { p: 'assets/effects/DefineSprite_54_dolphin3', f: 13, t: 'fish' },
        { p: 'assets/effects/DefineSprite_81_dolphin2', f: 13, t: 'fish' },
        { p: 'assets/effects/DefineSprite_108_dolphin1', f: 13, t: 'fish' }
      ];
      const layer = document.createElement('div');
      layer.style.cssText = 'position:absolute; inset:0; z-index:200; pointer-events:none; overflow:hidden;';
      const page = document.querySelector('.page') || document.body;
      page.appendChild(layer);

      function spawn() {
        if (localStorage.getItem('sp_setting_graphics') === 'false') return;
        if (Math.random() > 0.75) return; // Arttırılmış sıklık şansı (%75 ihtimalle çıkar)
        const c = cfg[Math.floor(Math.random() * cfg.length)];
        const img = document.createElement('img');
        img.style.position = 'absolute';
        // Kuşları küçülttük (30px)
        img.style.width = c.t === 'bird' ? '30px' : '70px';
        img.style.height = c.t === 'bird' ? '30px' : '70px';
        img.style.objectFit = 'contain';
        img.style.opacity = '0';
        img.style.filter = 'drop-shadow(0 8px 8px rgba(0,0,0,0.5))';

        // Kuşlar ekranın bir ucundan girip diğer ucundan tamamen çıksın (kaybolmadan önce ekran kenarına varsın)
        let flyRight = Math.random() > 0.5;
        let startX = c.t === 'bird' ? (flyRight ? -50 : 450) : (Math.random() * 350 - 20);

        // Kuşlar tüm ekranda random uçabilsin ve gemilerin üzerinden de geçebilsin
        let startY = c.t === 'bird' ? (Math.random() * 600 + 50) : (Math.random() * 150 + 400);

        // Kuşlar hareket eder, balıklar sabit noktada sadece kendi animasyonunu oynatır
        let moveX = c.t === 'bird' ? (flyRight ? 520 : -520) : 0;
        // moveY hafif çapraz uçuşlar için random
        let moveY = c.t === 'bird' ? ((Math.random() - 0.5) * 160) : 0;

        let duration = c.t === 'bird' ? 8000 : 1600; // Kuşlar tüm ekranı daha pürüzsüz geçsin diye 8sn

        img.style.transition = `opacity 0.6s, transform ${duration}ms linear`;
        img.style.left = startX + 'px';
        img.style.top = startY + 'px';

        let scale = moveX < 0 ? 'scaleX(-1)' : 'scaleX(1)';

        // Kuşun gidiş yönüne göre burnunu aşağı/yukarı eğ (rotate)
        let angle = 0;
        if (c.t === 'bird') {
          angle = Math.atan2(moveY, Math.abs(moveX)) * (180 / Math.PI);
          angle = angle * 0.5;
        }
        let rotate = c.t === 'bird' ? ` rotate(${angle}deg)` : '';

        img.style.transform = scale + rotate;

        layer.appendChild(img);

        let frame = 1;
        img.src = `${c.p}/${frame}.png`;

        setTimeout(() => {
          img.style.opacity = c.t === 'fish' ? '0.95' : '0.90'; // Arttırılmış netlik / kontrast
          img.style.transform = `translate(${moveX}px, ${moveY}px) ${scale}${rotate}`;
        }, 50);

        let frameInterval = c.t === 'bird' ? 100 : 130;
        const anim = setInterval(() => {
          frame++;
          if (frame > c.f) {
            if (c.t === 'fish') {
              clearInterval(anim);
              return;
            }
            frame = 1;
          }
          img.src = `${c.p}/${frame}.png`;
        }, frameInterval);

        setTimeout(() => {
          img.style.opacity = '0';
          setTimeout(() => {
            clearInterval(anim);
            if (img.parentNode) img.parentNode.removeChild(img);
          }, 600);
        }, duration - 600);
      }

      // Her 2 saniyede bir şans denesin
      setInterval(spawn, 2000);
      setTimeout(spawn, 500);
    })();
    // Kendi PNG karelerinle yumuşak geçişli alev animasyonu
    (function() {
      var fireInterval = null;
      var fireFrameIdx = 0;
      var firePreloaded = [];
      var FIRE_FRAMES = 30;

      // Tüm kareleri ön yükle
      for (var i = 1; i <= FIRE_FRAMES; i++) {
        var img = new Image();
        img.src = 'assets/effects/DefineSprite_61_fire/' + i + '.png';
        firePreloaded.push(img);
      }

      function startFire() {
        if (fireInterval) return;
        // Her fire elementine iki katman ekle (çapraz geçiş için)
        ['player-fire', 'npc-fire'].forEach(function(id) {
          var el = document.getElementById(id);
          if (!el) return;
          if (!el.querySelector('.fire-layer-0')) {
            for (var j = 0; j < 2; j++) {
              var layer = document.createElement('div');
              layer.className = 'fire-layer-' + j;
              layer.style.cssText = 'position:absolute;inset:0;background-size:contain;background-repeat:no-repeat;background-position:center bottom;transition:opacity 0.1s ease-in-out;opacity:0';
              el.appendChild(layer);
            }
          }
        });
        fireFrameIdx = 0;
        fireInterval = setInterval(function() {
          if (typeof active !== 'undefined' && !active) { stopFire(); return; }
          fireFrameIdx = (fireFrameIdx % FIRE_FRAMES) + 1;
          var path = 'assets/effects/DefineSprite_61_fire/' + fireFrameIdx + '.png';
          var currentLayer = fireFrameIdx % 2;
          var prevLayer = 1 - currentLayer;
          ['player-fire', 'npc-fire'].forEach(function(id) {
            var el = document.getElementById(id);
            if (!el || el.style.opacity === '0') return;
            var cl = el.querySelector('.fire-layer-' + currentLayer);
            var pl = el.querySelector('.fire-layer-' + prevLayer);
            if (cl) { cl.style.backgroundImage = 'url(' + path + ')'; cl.style.opacity = '1'; }
            if (pl) pl.style.opacity = '0';
          });
        }, 100);
      }

      function stopFire() {
        if (fireInterval) { clearInterval(fireInterval); fireInterval = null; }
      }

      window.startFire = startFire;
      window.stopFire = stopFire;
      startFire();
    })();

    /* ══════════════════════════════════════════════
       TİAMAT SPRİTE ANİMASYONU
    ══════════════════════════════════════════════ */
    const TIAMAT_FRAME_COLS = 6;
    const TIAMAT_FRAME_ROWS = 6;
    const TIAMAT_FRAME_COUNT = 36;
    const TIAMAT_FRAME_W = 132;
    const TIAMAT_FRAME_H = 141;

    function startTiamatAnimation(imgEl, spriteSrc) {
      const offCanvas = document.createElement('canvas');
      const offCtx = offCanvas.getContext('2d');
      const sheetImg = new Image();

      const displayCanvas = document.createElement('canvas');
      const dispCtx = displayCanvas.getContext('2d');

      let frameIdx = 0;
      let animInterval;
      let started = false;

      sheetImg.onload = function() {
        offCanvas.width = sheetImg.naturalWidth;
        offCanvas.height = sheetImg.naturalHeight;
        offCtx.drawImage(sheetImg, 0, 0);

        const expectedW = TIAMAT_FRAME_W * TIAMAT_FRAME_COLS;
        const expectedH = TIAMAT_FRAME_H * TIAMAT_FRAME_ROWS;
        const useFrameW = (sheetImg.naturalWidth === expectedW && sheetImg.naturalHeight === expectedH)
          ? TIAMAT_FRAME_W : Math.floor(sheetImg.naturalWidth / TIAMAT_FRAME_COLS);
        const useFrameH = (sheetImg.naturalWidth === expectedW && sheetImg.naturalHeight === expectedH)
          ? TIAMAT_FRAME_H : Math.floor(sheetImg.naturalHeight / TIAMAT_FRAME_ROWS);

        const DISPLAY_SIZE = 220;
        displayCanvas.width = DISPLAY_SIZE;
        displayCanvas.height = DISPLAY_SIZE;
        displayCanvas.className = 'ship-img';
        displayCanvas.id = 'npc-img';
        displayCanvas.style.width = DISPLAY_SIZE + 'px';
        displayCanvas.style.height = DISPLAY_SIZE + 'px';
        displayCanvas.style.maxWidth = DISPLAY_SIZE + 'px';
        displayCanvas.style.maxHeight = DISPLAY_SIZE + 'px';
        displayCanvas.style.mixBlendMode = 'normal';
        displayCanvas.style.display = 'block';
        displayCanvas.style.filter = 'drop-shadow(0 20px 40px rgba(0, 0, 0, 0.85)) drop-shadow(0 0 25px rgba(255, 50, 0, 0.5)) drop-shadow(0 0 50px rgba(255, 0, 0, 0.25))';
        displayCanvas.style.animation = 'tiamatPulse 2s ease-in-out infinite';

        // Center the frame in the canvas to preserve aspect ratio
        const srcRatio = useFrameW / useFrameH;
        let drawW, drawH, drawX, drawY;
        if (srcRatio > 1) {
          drawW = DISPLAY_SIZE;
          drawH = DISPLAY_SIZE / srcRatio;
          drawX = 0;
          drawY = (DISPLAY_SIZE - drawH) / 2;
        } else {
          drawH = DISPLAY_SIZE;
          drawW = DISPLAY_SIZE * srcRatio;
          drawX = (DISPLAY_SIZE - drawW) / 2;
          drawY = 0;
        }

        if (imgEl && imgEl.parentNode) {
          imgEl.style.display = 'none';
          imgEl.parentNode.replaceChild(displayCanvas, imgEl);
        }

        function drawFrame(idx) {
          const col = idx % TIAMAT_FRAME_COLS;
          const row = Math.floor(idx / TIAMAT_FRAME_COLS);
          const sx = col * useFrameW;
          const sy = row * useFrameH;
          dispCtx.clearRect(0, 0, DISPLAY_SIZE, DISPLAY_SIZE);
          dispCtx.drawImage(offCanvas, sx, sy, useFrameW, useFrameH, drawX, drawY, drawW, drawH);
        }

        drawFrame(0);
        started = true;

        animInterval = setInterval(() => {
          if (!active) {
            clearInterval(animInterval);
            return;
          }
          frameIdx = (frameIdx + 1) % TIAMAT_FRAME_COUNT;
          window.tiamatCurrentFrame = frameIdx;
          drawFrame(frameIdx);
        }, 80);
      };

      sheetImg.onerror = function() {
        if (imgEl) {
          imgEl.style.display = 'block';
          imgEl.style.maxWidth = '220px';
          imgEl.style.maxHeight = '220px';
          imgEl.style.mixBlendMode = 'normal';
          imgEl.style.filter = 'drop-shadow(0 20px 40px rgba(0, 0, 0, 0.85)) drop-shadow(0 0 25px rgba(255, 50, 0, 0.5))';
        }
      };

      sheetImg.src = spriteSrc;
    }
