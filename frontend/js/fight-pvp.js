    /* ══════════════════════════════════════════════
       v7 — Klasik Seafight PvP Kiting & Takip Hareket Sistemi
    ══════════════════════════════════════════════ */
    ATTACK_API_URL = (window.__API_URL__ || window.location.origin) + '/api/combat/pvp';

    npc.name = localStorage.getItem('sp_current_target_name') || t('pirate');
    var _pvpBase = (localStorage.getItem('sp_current_target_img') || 'assets/ships/elitship/default/1.png').replace(/\/\d+\.png$/, '');
    npc.img = _pvpBase + '/1.png';
    npc.fullImg = _pvpBase + '/1.png';
    npc.damagedImg = _pvpBase + '/9.png';
    npc.isPvP = true;
    npc.hp = 30000;
    npc.maxHp = 30000;

    if (npcNameEl) npcNameEl.textContent = npc.name;

    function resolveShipFolderFromMeta(activeDesign, shipLevel, visualShipLevel) {
      if (activeDesign) {
        const df = activeDesign === 'kristal_queen' ? 'kristalquen' : activeDesign;
        return `assets/items/shop/${df}`;
      }
      const visLvl = visualShipLevel != null ? parseInt(visualShipLevel) : null;
      const dispLvl = (visLvl != null && visLvl >= 0) ? visLvl : (parseInt(shipLevel) || 0);
      return dispLvl > 0 ? `assets/ships/elitship/elit${dispLvl}/images` : 'assets/ships/elitship/default';
    }

    function getPlayerBaseFolder() {
      if (window._playerShipBaseFolder) return window._playerShipBaseFolder;
      try {
        const cached = JSON.parse(localStorage.getItem('sp_player') || '{}');
        if (cached && (cached.active_design || cached.ship_level != null || cached.visual_ship_level != null)) {
          return resolveShipFolderFromMeta(cached.active_design, cached.ship_level, cached.visual_ship_level);
        }
      } catch (_) {}
      return 'assets/ships/elitship/default';
    }

    const _preloadedShipFolders = new Set();
    function preloadShipFolder(baseFolder) {
      if (!baseFolder || _preloadedShipFolders.has(baseFolder)) return;
      _preloadedShipFolders.add(baseFolder);
      ['1.png', '3.png', '5.png', '7.png', '9.png', '11.png', '13.png', '15.png'].forEach(f => {
        const im = new Image();
        im.src = `${baseFolder}/${f}`;
      });
    }

    preloadShipFolder(getPlayerBaseFolder());
    preloadShipFolder(_pvpBase);

    // Klasik Seafight 4 İzometrik Yön Karesi:
    //  - NE (Sağ-Yukarı): 3.png  (tam) / 11.png (hasarlı)
    //  - NW (Sol-Yukarı): 5.png  (tam) / 13.png (hasarlı)
    //  - SW (Sol-Aşağı):  1.png  (tam) / 9.png  (hasarlı)
    //  - SE (Sağ-Aşağı):  7.png  (tam) / 15.png (hasarlı)
    const SF_QUAD = {
      NE: { key: 'NE', sx:  1, sy: -1, opposite: 'SW', img: '3.png', dmgImg: '11.png' },
      NW: { key: 'NW', sx: -1, sy: -1, opposite: 'SE', img: '5.png', dmgImg: '13.png' },
      SW: { key: 'SW', sx: -1, sy:  1, opposite: 'NE', img: '1.png', dmgImg: '9.png'  },
      SE: { key: 'SE', sx:  1, sy:  1, opposite: 'NW', img: '7.png', dmgImg: '15.png' }
    };
    const SF_QUAD_LIST = [SF_QUAD.NE, SF_QUAD.NW, SF_QUAD.SW, SF_QUAD.SE];

    function dirFromDelta(dx, dy, fallbackDir) {
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return fallbackDir || 'NE';
      if (dy < 0) return dx >= 0 ? 'NE' : 'NW';
      return dx >= 0 ? 'SE' : 'SW';
    }

    function applySeafightSprite(imgEl, baseFolder, dirKey, isDamaged) {
      if (!imgEl || !baseFolder) return;
      preloadShipFolder(baseFolder);

      const q = SF_QUAD[dirKey] || SF_QUAD.SW;
      const frameFile = isDamaged ? q.dmgImg : q.img;
      const desiredPath = `${baseFolder}/${frameFile}`;

      if (imgEl.dataset.curSprite !== desiredPath) {
        imgEl.dataset.curSprite = desiredPath;
        imgEl.onload = repositionFires;
        imgEl.src = desiredPath;
      }
      if (imgEl.style.transform !== 'none') {
        imgEl.style.transform = 'none';
      }
    }

    var _origRefreshHP1 = window.refreshHP;
    window.refreshHP = function() {
      if (_origRefreshHP1) _origRefreshHP1();
      if (npc.isPvP) {
        repositionFires();
      }
    };

    setupWarBg();

    /* ══════════════════════════════════════════════
       KLASİK SEAFIGHT 1v1 PVP KARŞILIKLI KOVALAMA MOTORU
       - İki gemi birbirinden kaçmak yerine sürekli birbirinin
         bordasına ve arkasına sarkmaya çalışır (deniz it dalaşı):
         * Avcı (hunter) rakibin dönüş hattını kesip kuyruğunu kovalar.
         * Karşı kovalayan (counter) kaçmak yerine dar kanat dönüşüyle
           rakibin arkasına dolanıp kovalama üstünlüğünü almaya çalışır.
         * Roller ve dönüş yönü doğal aralıklarla değişir; gemiler
           sürekli yakın/orta menzilde (72-135px) canlı kovalamaca yapar.
         * Yalnızca izometrik gövde açısına uyumlu çapraz (31°-47°)
           yönlerde ilerler, ada görsellerine ve birbirine çarpmaz.
    ══════════════════════════════════════════════ */
    window._pvpDynamicPos = {
      'player-node': null,
      'npc-node': null
    };

    function createShipAgent(startDir) {
      const q = SF_QUAD[startDir] || SF_QUAD.NE;
      return {
        x: 0, y: 0,
        tx: 0, ty: 0,
        vx: q.sx * 0.78,
        vy: q.sy * 0.62,
        dir: startDir,
        waitUntil: 0,
        dirLockUntil: 0,
        nextReevalAt: 0,
        moving: false
      };
    }

    const _sfPvp = {
      initialized: false,
      lastTs: performance.now(),
      hunter: 'player', // 'player' | 'npc' (ikisi de kovalar, hunter iç hattan keser)
      roleSwitchAt: 0,
      orbitSign: Math.random() < 0.5 ? 1 : -1, // +1 veya -1 dönüş yönü
      orbitFlipAt: 0,
      player: createShipAgent('NE'),
      npc: createShipAgent('SW'),
      islandsCache: null,
      islandsCacheW: 0,
      islandsCacheH: 0,
      hullOffsetY: { 'player-node': null, 'npc-node': null }
    };

    function refreshHullOffsets() {
      ['player-node', 'npc-node'].forEach(id => {
        const node = document.getElementById(id);
        const img = node ? node.querySelector('.ship-img') : null;
        if (!node || !img) return;
        const wrapH = node.offsetHeight || 104;
        const imgH = img.offsetHeight || 60;
        const imgTop = img.offsetTop || 0;
        _sfPvp.hullOffsetY[id] = -(wrapH * 0.5) + imgTop + (imgH * 0.5);
      });
    }

    window.addEventListener('resize', () => {
      _sfPvp.islandsCache = null;
      _sfPvp.hullOffsetY['player-node'] = null;
      _sfPvp.hullOffsetY['npc-node'] = null;
    });

    // PvP ekranındaki ada görsellerinin (#war-bg-tl, #war-bg-br) gerçek ekran alanlarını hesapla
    function getIslandObstacles(bf) {
      if (!bf) return [];
      const W = bf.clientWidth || 390;
      const H = bf.clientHeight || 640;
      if (_sfPvp.islandsCache && _sfPvp.islandsCacheW === W && _sfPvp.islandsCacheH === H) {
        return _sfPvp.islandsCache;
      }

      const br = bf.getBoundingClientRect();
      const obstacles = [];
      ['war-bg-tl', 'war-bg-br'].forEach(id => {
        const el = document.getElementById(id);
        if (!el || el.style.display === 'none') return;
        const r = el.getBoundingClientRect();
        // Görsel henüz yüklenmediyse CSS varsayılan ölçüleriyle koruma bölgesi kur
        const w = r.width > 20 ? r.width : (id === 'war-bg-tl' ? 145 : 155);
        const h = r.height > 20 ? r.height : w;
        const cx = r.width > 20
          ? (r.left - br.left + w * 0.5)
          : (id === 'war-bg-tl' ? (w * 0.5 - 8) : (W - w * 0.5 + 8));
        const cy = r.height > 20
          ? (r.top - br.top + h * 0.5)
          : (id === 'war-bg-tl' ? (h * 0.5 - 8) : (H - 78 - h * 0.5));
        // Ada yarıçapı + gemi gövde/bilgi barı güvenlik payı (36px)
        obstacles.push({ cx, cy, r: Math.max(w, h) * 0.47 + 36 });
      });

      // Görseller yüklendiyse cache'e al
      const tlEl = document.getElementById('war-bg-tl');
      const brEl = document.getElementById('war-bg-br');
      const loaded = (!tlEl || tlEl.naturalHeight > 0) && (!brEl || brEl.naturalHeight > 0);
      if (loaded) {
        _sfPvp.islandsCache = obstacles;
        _sfPvp.islandsCacheW = W;
        _sfPvp.islandsCacheH = H;
      }
      return obstacles;
    }

    function isPointInIsland(x, y, islands) {
      for (let i = 0; i < islands.length; i++) {
        const ob = islands[i];
        const dx = x - ob.cx;
        const dy = y - ob.cy;
        if (dx * dx + dy * dy < ob.r * ob.r) return true;
      }
      return false;
    }

    function segmentHitsIsland(x1, y1, x2, y2, islands) {
      if (!islands || islands.length === 0) return false;
      const steps = 7;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const sx = x1 + (x2 - x1) * t;
        const sy = y1 + (y2 - y1) * t;
        if (isPointInIsland(sx, sy, islands)) return true;
      }
      return false;
    }

    function computeHullCenterY(nodeId, node, img, wrapCenterY) {
      if (_sfPvp.hullOffsetY[nodeId] == null && node && img) {
        const wrapH = node.offsetHeight || 104;
        const imgH = img.offsetHeight || 60;
        const imgTop = img.offsetTop || 0;
        _sfPvp.hullOffsetY[nodeId] = -(wrapH * 0.5) + imgTop + (imgH * 0.5);
      }
      return wrapCenterY + (_sfPvp.hullOffsetY[nodeId] != null ? _sfPvp.hullOffsetY[nodeId] : -22);
    }

    // Karşılıklı kovalama (it dalaşı) için en stabil ve doğal Seafight çapraz rotasını seçer
    function pickSeafightClickTarget(ship, other, bounds, islands, role, orbitSign, now) {
      const candidates = [];
      const anglesRad = [0.56, 0.68, 0.80]; // ~32°, 39°, 46° (izometrik gövde açıları)
      const stepLens = [82, 110, 138];

      const dxToOther = other.x - ship.x;
      const dyToOther = other.y - ship.y;
      const distNow = Math.max(1, Math.hypot(dxToOther, dyToOther));
      const toOtherX = dxToOther / distNow;
      const toOtherY = dyToOther / distNow;

      // Rakibin etrafında kovalama teğet yönü
      const tangX = -toOtherY * orbitSign;
      const tangY =  toOtherX * orbitSign;

      const oSpd = Math.hypot(other.vx || 0, other.vy || 0);
      const ovx = oSpd > 0.05 ? (other.vx / oSpd) : (SF_QUAD[other.dir].sx * 0.78);
      const ovy = oSpd > 0.05 ? (other.vy / oSpd) : (SF_QUAD[other.dir].sy * 0.62);

      let aimX, aimY;
      if (distNow > 155) {
        aimX = other.x + tangX * 32;
        aimY = other.y + tangY * 32;
      } else if (role === 'hunter') {
        aimX = other.x - ovx * 38 + tangX * 52;
        aimY = other.y - ovy * 38 + tangY * 52;
      } else {
        aimX = other.x + tangX * 88 + toOtherX * 14;
        aimY = other.y + tangY * 88 + toOtherY * 14;
      }

      aimX = Math.max(bounds.minX + 14, Math.min(bounds.maxX - 14, aimX));
      aimY = Math.max(bounds.minY + 14, Math.min(bounds.maxY - 14, aimY));

      const adx = aimX - ship.x;
      const ady = aimY - ship.y;
      const aLen = Math.max(1, Math.hypot(adx, ady));
      const aimDirX = adx / aLen;
      const aimDirY = ady / aLen;

      for (const q of SF_QUAD_LIST) {
        for (const ang of anglesRad) {
          const ux = q.sx * Math.cos(ang);
          const uy = q.sy * Math.sin(ang);

          for (const len of stepLens) {
            const nx = ship.x + ux * len;
            const ny = ship.y + uy * len;

            if (nx < bounds.minX || nx > bounds.maxX || ny < bounds.minY || ny > bounds.maxY) continue;
            if (segmentHitsIsland(ship.x, ship.y, nx, ny, islands)) continue;

            const midX = (ship.x + nx) * 0.5;
            const midY = (ship.y + ny) * 0.5;
            const dEnd = Math.hypot(nx - other.x, ny - other.y);
            const dMid = Math.hypot(midX - other.x, midY - other.y);

            if (dEnd < 68 || dMid < 60) continue;

            let score = 0;

            // 1. Kovalama noktasına hizalama
            const alignAim = ux * aimDirX + uy * aimDirY;
            score += alignAim * 62;

            // 2. Birbirinden kaçmayı engelle, yakın takibi ödüllendir
            const alignToOther = ux * toOtherX + uy * toOtherY;
            if (distNow > 130 && alignToOther < 0) {
              score -= 55;
            } else if (alignToOther > 0.1) {
              score += 18;
            }

            // 3. İdeal kovalamaca aralığı (75–132px)
            if (dEnd >= 75 && dEnd <= 132) score += 38;
            else if (dEnd > 132 && dEnd <= 168) score += 16;
            else if (dEnd > 168) score -= 28;

            // 4. Stabil yön sürekliliği (ani 180° kırılmayı güçlü biçimde engelle)
            if (q.key === SF_QUAD[ship.dir].opposite) {
              score -= 48;
            } else if (q.key === ship.dir) {
              score += 14;
            } else {
              score += 16;
            }

            // 5. Duvar kenarlarından uzak dur
            if (nx < bounds.minX + 20 || nx > bounds.maxX - 20 || ny < bounds.minY + 20 || ny > bounds.maxY - 20) {
              score -= 14;
            }

            // Daha uzun akıcı bacakları hafifçe ödüllendir
            score += len * 0.05;
            score += Math.random() * 3;
            candidates.push({ tx: nx, ty: ny, dir: q.key, score });
          }
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.score - a.score);
        const chosen = candidates[0];
        ship.tx = chosen.tx;
        ship.ty = chosen.ty;
        ship.dir = chosen.dir;
        ship.dirLockUntil = now + 420;
        ship.moving = true;
        ship.nextReevalAt = now + (role === 'hunter' ? 780 : 950);
        return;
      }

      // Köşede/adada sıkışılırsa açık deniz merkezine doğru güvenli rota
      let safeX = (bounds.cx + other.x) * 0.5;
      let safeY = (bounds.cy + other.y) * 0.5;
      if (isPointInIsland(safeX, safeY, islands) || Math.hypot(safeX - other.x, safeY - other.y) < 70) {
        safeX = bounds.cx;
        safeY = bounds.cy;
        for (let attempt = 0; attempt < 8; attempt++) {
          const tryX = bounds.cx + (Math.random() - 0.5) * 90;
          const tryY = bounds.cy + (Math.random() - 0.5) * 90;
          if (!isPointInIsland(tryX, tryY, islands) && Math.hypot(tryX - other.x, tryY - other.y) >= 70) {
            safeX = tryX;
            safeY = tryY;
            break;
          }
        }
      }
      ship.tx = safeX;
      ship.ty = safeY;
      ship.dir = dirFromDelta(ship.tx - ship.x, ship.ty - ship.y, ship.dir);
      ship.dirLockUntil = now + 420;
      ship.moving = true;
      ship.nextReevalAt = now + 750;
    }

    function stepSeafightShip(ship, other, bounds, islands, role, orbitSign, isDamaged, dtSec, now) {
      if (now < ship.waitUntil) {
        ship.moving = false;
        return;
      }

      if (ship.moving && now >= ship.nextReevalAt && now >= ship.dirLockUntil) {
        const dxToOther = other.x - ship.x;
        const dyToOther = other.y - ship.y;
        const distToOther = Math.max(1, Math.hypot(dxToOther, dyToOther));
        const curDotOther = (ship.vx * dxToOther + ship.vy * dyToOther) / distToOther;
        // Yalnızca mesafe gerçekten açıldıysa veya rakibin tersine çok sapıldıysa orta yolda rota güncelle
        if (distToOther > 155 || (distToOther > 120 && curDotOther < -0.35)) {
          pickSeafightClickTarget(ship, other, bounds, islands, role, orbitSign, now);
        } else {
          ship.nextReevalAt = now + 650;
        }
      }

      if (!ship.moving) {
        pickSeafightClickTarget(ship, other, bounds, islands, role, orbitSign, now);
      }

      const dx = ship.tx - ship.x;
      const dy = ship.ty - ship.y;
      const dist = Math.hypot(dx, dy);

      // Stabil ve gözle rahat takip edilen klasik Seafight hızı
      const baseSpeed = isDamaged ? 80 : 100;
      const speed = role === 'hunter' ? (baseSpeed + 6) : baseSpeed;
      const step = speed * dtSec;

      if (dist <= step || dist < 4) {
        ship.x = ship.tx;
        ship.y = ship.ty;
        ship.moving = false;
        ship.waitUntil = 0; // Duraksama yok, kesintisiz akıcı süzülme
      } else {
        const ux = dx / dist;
        const uy = dy / dist;
        const nextX = ship.x + ux * step;
        const nextY = ship.y + uy * step;

        // Anlık ada koruma kontrolü
        if (isPointInIsland(nextX, nextY, islands) && !isPointInIsland(ship.x, ship.y, islands)) {
          ship.moving = false;
          pickSeafightClickTarget(ship, other, bounds, islands, role, orbitSign, now);
          return;
        }

        // Canlı gemi-gemi çarpışma önleyici
        const curSep = Math.hypot(ship.x - other.x, ship.y - other.y);
        const nextSep = Math.hypot(nextX - other.x, nextY - other.y);
        if (nextSep < 58 && nextSep < curSep) {
          ship.moving = false;
          pickSeafightClickTarget(ship, other, bounds, islands, role, orbitSign, now);
          return;
        }

        ship.x = nextX;
        ship.y = nextY;
        ship.vx = ux;
        ship.vy = uy;
        ship.dir = dirFromDelta(dx, dy, ship.dir);
      }
    }

    function seafightPvpLoop(now) {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - _sfPvp.lastTs) * 0.001));
      _sfPvp.lastTs = now;

      if (active && npc && npc.isPvP) {
        const bf = document.getElementById('battlefield');
        const pNode = document.getElementById('player-node');
        const nNode = document.getElementById('npc-node');

        if (bf && pNode && nNode) {
          const W = bf.clientWidth || 390;
          const H = bf.clientHeight || 640;
          const islands = getIslandObstacles(bf);

          const bounds = {
            minX: 54,
            maxX: Math.max(170, W - 54),
            minY: 74,
            maxY: Math.max(220, H - 142),
            cx: W * 0.5,
            cy: (74 + Math.max(220, H - 142)) * 0.5
          };

          if (!_sfPvp.initialized) {
            _sfPvp.initialized = true;
            _sfPvp.player.x = Math.max(bounds.minX + 14, bounds.cx - 72);
            _sfPvp.player.y = Math.min(bounds.maxY - 14, bounds.cy + 56);
            _sfPvp.player.tx = _sfPvp.player.x;
            _sfPvp.player.ty = _sfPvp.player.y;
            _sfPvp.player.waitUntil = 0;

            _sfPvp.npc.x = Math.min(bounds.maxX - 14, bounds.cx + 72);
            _sfPvp.npc.y = Math.max(bounds.minY + 14, bounds.cy - 54);
            _sfPvp.npc.tx = _sfPvp.npc.x;
            _sfPvp.npc.ty = _sfPvp.npc.y;
            _sfPvp.npc.waitUntil = 0;

            _sfPvp.roleSwitchAt = now + 4800;
            _sfPvp.orbitFlipAt = now + 8200;
            refreshHullOffsets();
          }

          const pDamaged = (player.hp / Math.max(1, player.maxHp)) * 100 <= 50;
          const nDamaged = (npc.hp / Math.max(1, npc.maxHp)) * 100 <= 50;

          if (now >= _sfPvp.roleSwitchAt) {
            _sfPvp.roleSwitchAt = now + 4500 + Math.random() * 2000;
            _sfPvp.hunter = _sfPvp.hunter === 'player' ? 'npc' : 'player';
          }
          if (now >= _sfPvp.orbitFlipAt) {
            _sfPvp.orbitFlipAt = now + 7200 + Math.random() * 2800;
            _sfPvp.orbitSign = -_sfPvp.orbitSign;
          }

          const pRole = _sfPvp.hunter === 'player' ? 'hunter' : 'counter';
          const nRole = _sfPvp.hunter === 'npc' ? 'hunter' : 'counter';

          stepSeafightShip(_sfPvp.player, _sfPvp.npc, bounds, islands, pRole, _sfPvp.orbitSign, pDamaged, dtSec, now);
          stepSeafightShip(_sfPvp.npc, _sfPvp.player, bounds, islands, nRole, _sfPvp.orbitSign, nDamaged, dtSec, now);

          pNode.style.transform = `translate3d(${_sfPvp.player.x.toFixed(1)}px, ${_sfPvp.player.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          nNode.style.transform = `translate3d(${_sfPvp.npc.x.toFixed(1)}px, ${_sfPvp.npc.y.toFixed(1)}px, 0) translate(-50%, -50%)`;

          pNode.style.zIndex = _sfPvp.player.y >= _sfPvp.npc.y ? '4' : '3';
          nNode.style.zIndex = _sfPvp.npc.y > _sfPvp.player.y ? '4' : '3';

          const pImg = pNode.querySelector('.ship-img');
          const nImg = document.getElementById('npc-img');

          // Önbellekli ofsetle sıfır layout-reflow: gülleler tam gemi gövde merkezine kilitli
          window._pvpDynamicPos['player-node'] = { x: _sfPvp.player.x, y: computeHullCenterY('player-node', pNode, pImg, _sfPvp.player.y) };
          window._pvpDynamicPos['npc-node']    = { x: _sfPvp.npc.x,    y: computeHullCenterY('npc-node', nNode, nImg, _sfPvp.npc.y) };

          applySeafightSprite(pImg, getPlayerBaseFolder(), _sfPvp.player.dir, pDamaged);
          applySeafightSprite(nImg, _pvpBase, _sfPvp.npc.dir, nDamaged);
        }
      }
      requestAnimationFrame(seafightPvpLoop);
    }
    requestAnimationFrame(seafightPvpLoop);

    /* ══════════════════════════════════════════════
        START COMBAT (PvP)
    ══════════════════════════════════════════════ */
    async function startCombat() {
      try {
        const res = await fetch(`${ATTACK_API_URL}/start`, {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json', 
            'Authorization': `Bearer ${token}`,
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify({ isPvP: true })
        });
        const data = await res.json();
        if (res.ok) {
          player.hp = data.playerHp; player.maxHp = data.playerMaxHp;
          npc.hp = data.npcHp; npc.maxHp = data.npcMaxHp;
          player.cooldownMs = data.playerCooldownMs || 4000;

          window._playerShipBaseFolder = resolveShipFolderFromMeta(data.active_design, data.ship_level, data.visual_ship_level);
          preloadShipFolder(window._playerShipBaseFolder);
          if (data.fullImg) {
            _pvpBase = data.fullImg.replace(/\/\d+\.png$/, '');
            preloadShipFolder(_pvpBase);
          }

          if (data.isPvP) {
            if (data.npcName) {
              npc.name = data.npcName;
              document.getElementById('npc-name').textContent = data.npcName;
            }
          }

          const npcRankLeftEl = document.getElementById('npc-rank-left');
          const npcRankRightEl = document.getElementById('npc-rank-right');
          if (npcRankLeftEl) {
            if (data.pvpOpponentMainRankBadge) {
              npcRankLeftEl.src = `assets/ui/rank/rank${data.pvpOpponentMainRankBadge}.png`;
              npcRankLeftEl.title = data.pvpOpponentMainRankName || '';
              npcRankLeftEl.classList.remove('hidden');
            } else {
              npcRankLeftEl.classList.add('hidden');
            }
          }
          if (npcRankRightEl) {
            if (data.pvpOpponentRankBadge) {
              npcRankRightEl.src = `assets/ui/pvp-badges/${data.pvpOpponentRankBadge}.png`;
              npcRankRightEl.title = data.pvpOpponentRankName || 'Tayfa';
              npcRankRightEl.classList.remove('hidden');
            } else {
              npcRankRightEl.classList.add('hidden');
            }
          }
          const npcPidEl = document.getElementById('npc-pid');
          if (npcPidEl) {
            if (data.pvpOpponentId) {
              npcPidEl.textContent = `#ID:${data.pvpOpponentId}`;
              npcPidEl.style.display = 'block';
            } else {
              npcPidEl.style.display = 'none';
            }
          }

          refreshHP();
          attackInterval = setInterval(doAttack, player.cooldownMs || 4000);
        } else {
          if (data.noCannons) {
            const ncModal = document.getElementById('nocannon-modal');
            if (ncModal) ncModal.style.display = 'flex';
          } else {
            window.showAlert(data.error, t('server_error'), true);
            goTo('map.html');
          }
        }
      } catch (e) {
        logError('fight-pvp:attack', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
          goTo('map.html');
          return;
        }
      }
    }

    const ncEquipBtn = document.getElementById('nocannon-goto-equip');
    if (ncEquipBtn) ncEquipBtn.addEventListener('click', () => {
      goTo('equipment.html');
    });
    const ncCloseBtn = document.getElementById('nocannon-close');
    if (ncCloseBtn) ncCloseBtn.addEventListener('click', () => {
      const ncModal = document.getElementById('nocannon-modal');
      if (ncModal) ncModal.style.display = 'none';
      goTo('map.html');
    });

    /* ══════════════════════════════════════════════
       END FIGHT (PvP)
    ══════════════════════════════════════════════ */
    let pvpWon = false;

    function endFight(won, rewards, leveledUp, newLevel, serverHp, note) {
      if (!active) return;
      pvpWon = won;
      active = false;
      if (attackInterval) { clearInterval(attackInterval); attackInterval = null; }
      if (bossSocket) {
        try { bossSocket.disconnect(); } catch (e) {}
        bossSocket = null;
      }
      if (bossPollInterval) { clearInterval(bossPollInterval); bossPollInterval = null; }

      if (player) {
        let existing = {};
        try { existing = JSON.parse(localStorage.getItem('sp_player') || '{}'); } catch(e) {}
        existing.hp = serverHp !== undefined ? serverHp : player.hp;
        existing.max_hp = player.maxHp || existing.max_hp;
        if (newLevel) existing.level = newLevel;
        if (player.ship_level != null) existing.ship_level = player.ship_level;
        if (player.visual_ship_level != null) existing.visual_ship_level = player.visual_ship_level;
        if (player.active_design) existing.active_design = player.active_design;
        localStorage.setItem('sp_player', JSON.stringify(existing));
      }

      const rw = rewards || {};
      const titleEl = document.getElementById('outcome-title');
      const subEl = document.getElementById('outcome-sub');
      const rewardsEl = document.getElementById('outcome-rewards');

      let titleText, subText;

      if (won) {
        titleText = npc.name.toUpperCase();
        subText = t('pvp_victory_msg', { name: npc.name });
      } else {
        titleText = t('pvp_header');
        subText = t('pvp_defeat_msg', { name: npc.name });
      }

      titleEl.textContent = titleText;
      titleEl.className = won ? 'outcome-title win' : 'outcome-title loss';
      subEl.textContent = subText;

      if (won) {
        if (typeof triggerShipSink === 'function') triggerShipSink('npc-node');
        else { const targetNode = document.getElementById('npc-node'); if (targetNode) targetNode.classList.add('sinking'); }
      } else {
        if (typeof triggerShipSink === 'function') triggerShipSink('player-node');
        else { const playerNode = document.getElementById('player-node'); if (playerNode) playerNode.classList.add('sinking'); }
      }

      let html = '';
      const bp = rw.pvpPoints !== undefined ? rw.pvpPoints : (won ? 3 : 0);
      const bpSign = bp > 0 ? '+' : '';
      const bpColor = bp > 0 ? '#ffd700' : '#ff6b6b';
      html += `<div class="outcome-reward-row"><span style="font-size:1.1rem;">⚔️</span><span style="color: ${bpColor}; font-weight: bold; font-family: 'Cinzel', serif; font-size: 1.1rem; text-shadow: 0 0 5px rgba(0,0,0,0.5);">${bpSign}${bp} ${t('battle_points')}</span></div>`;

      if (leveledUp) html += `<div class="outcome-lvlup">${t('level_up')} → ${newLevel} LVL</div>`;
      rewardsEl.innerHTML = html;
      setTimeout(() => document.getElementById('outcome').classList.add('show'), 1650);
    }

    /* ══════════════════════════════════════════════
       OVERRIDE RETURN: WIN → PvP page, LOSE → map
    ══════════════════════════════════════════════ */
    window.handleReturn = function() {
      window._pvpDynamicPos = null;
      localStorage.removeItem('sp_combat_is_tower');
      localStorage.removeItem('sp_combat_tower_id');
      localStorage.removeItem('sp_combat_is_weekly_boss');
      localStorage.removeItem('sp_combat_is_tiamat');
      localStorage.removeItem('sp_combat_is_pvp');
      localStorage.removeItem('sp_boss_dmg_dealt');
      fetch(`${SHARED_API_URL}/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, 'X-Requested-With': 'XMLHttpRequest' }
      }).catch(e => {
        logError('fight-pvp:end', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }).finally(() => { sessionStorage.setItem('sp_navigating','1'); window.location.replace(pvpWon ? 'pvp.html' : 'map.html'); });
    };

    async function showPage() {
      if (window._playerDataPromise) {
        try { await window._playerDataPromise; } catch (e) {}
      }
      if (typeof readyNow === 'function') readyNow();
      const page = document.querySelector('.page');
      if (page) page.classList.add('visible');
    }

    startCombat().finally(showPage);
