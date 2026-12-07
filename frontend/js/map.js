    // NPC isimlerinden asset dosya anahtarına dönüşüm (oyun verisi içermez, sadece resim yolu için)
    function getNpcFrontKey(name) {
      const map = {
        'Blackpearl': 'blackpearl', 'Rackham': 'rackham', 'Calicos Jack': 'calicosJack',
        'Wild 13': 'wild13', 'Red Korsar': 'red korsar', 'Ratpack': 'ratpack',
        'Sinclares Men': 'sinclaresmen', 'Tortuga Gang': 'tortugagang', 'Los Renegados': 'losrenegados',
        'Calocosmen': 'calocosmen', 'Morgansbuccaneers': 'morgansbuccaneers',
        'Flyingdutchman': 'flyingdutchman', 'Kiliwallis': 'kiliwallis',
        'Kilimatu': 'kilimatu', 'Kokelua': 'kokelua', 'Kiribati': 'kiribati'
      };
      return map[name] || 'default';
    }

    // State variables
    var player = { level: 1, gold: 0, pearl: 0, elite_points: 0, tier: 1, xp: 0, hp: 10000, max_hp: 10000, username: "Korsan", rankBadge: 13, rankName: "Kara Korsan" };
    var currentMapLevel = 1;
    var currentMapSub = 1;
    var mapNpcs = {};
    var mapBoss = null;
    var foundNpc = null;
    var bossRewardsCache = null; // { rank: { pearls, ammo } }
    var tiamatAvailable = false;
    var tiamatRespawnAt = null;

    const ROOT = window.__API_URL__ || '';

    var uiLocked = false;
    var isRepairing = false;
    var repairInterval = null;
    var repairCooldownEnd = 0;
    var repairCooldownTimer = null;

    const btnSearch = document.getElementById('btn-search');

    function getNpcInfoPanel() {
      return document.getElementById('npc-info-panel');
    }

    function fmt(n) { return Number(n||0).toLocaleString('en-US'); }

    function toast(msg, duration = 2500) {
      window.showAlert(msg, 'SEAPIRATES', false);
    }

    function setUiLocked(locked) {
      uiLocked = locked;
      
      const btnSearchEl = document.getElementById('btn-search');
      if (btnSearchEl) {
        btnSearchEl.disabled = locked;
        btnSearchEl.style.opacity = locked ? '0.6' : '1';
        btnSearchEl.style.cursor = locked ? 'not-allowed' : 'pointer';
      }

      const prevMapBtn = document.getElementById('btn-prev-map');
      const nextMapBtn = document.getElementById('btn-next-map');
      if (prevMapBtn) {
        prevMapBtn.style.pointerEvents = locked ? 'none' : 'auto';
        prevMapBtn.style.opacity = locked ? '0.5' : '1';
      }
      if (nextMapBtn) {
        nextMapBtn.style.pointerEvents = locked ? 'none' : 'auto';
        nextMapBtn.style.opacity = locked ? '0.5' : '1';
      }

      const actionCards = document.querySelectorAll('.action-card');
      actionCards.forEach(card => {
        card.style.pointerEvents = locked ? 'none' : 'auto';
        card.style.opacity = locked ? '0.5' : '1';
      });

      const stackBtns = document.querySelectorAll('.stack-btn');
      stackBtns.forEach(btn => {
        btn.style.pointerEvents = locked ? 'none' : 'auto';
        btn.style.opacity = locked ? '0.5' : '1';
      });
    }

    // Helper functions for map coordinate math
    function getPrevMap(level, sub) {
      if (level === 1 && sub === 1) return null;
      if (sub === 2) {
        return { level, sub: 1 };
      } else {
        const prevLvl = level - 1;
        const prevSub = (prevLvl <= 4) ? 2 : 1;
        return { level: prevLvl, sub: prevSub };
      }
    }

    function getNextMap(level, sub) {
      if (level === 10 && sub === 1) return null;
      if (level <= 4 && sub === 1) {
        return { level, sub: 2 };
      } else {
        const nextLvl = level + 1;
        return { level: nextLvl, sub: 1 };
      }
    }

    // Map Navigation UI updates
    function updateMapNavigationButtons() {
      const prev = getPrevMap(currentMapLevel, currentMapSub);
      const btnPrev = document.getElementById('btn-prev-map');
      if (prev) {
        btnPrev.style.visibility = 'visible';
        btnPrev.innerHTML = `◀ ${t('page_map')} ${prev.level}-${prev.sub}`;
        btnPrev.className = 'nav-arrow-btn';
        btnPrev.onclick = () => doChangeMap(prev.level, prev.sub, btnPrev);
      } else {
        btnPrev.style.visibility = 'hidden';
      }

      document.getElementById('lbl-current-map').innerText = `${currentMapLevel}-${currentMapSub}`;

      const next = getNextMap(currentMapLevel, currentMapSub);
      const btnNext = document.getElementById('btn-next-map');
      if (next) {
        btnNext.style.visibility = 'visible';
        if (next.level > player.level) {
          btnNext.innerHTML = `${t('page_map')} ${next.level}-${next.sub} 🔒`;
          btnNext.className = 'nav-arrow-btn locked';
          btnNext.onclick = () => toast(`🔒 ${t('level_required')}${next.level}`, 3000);
        } else {
          btnNext.innerHTML = `${t('page_map')} ${next.level}-${next.sub} ▶`;
          btnNext.className = 'nav-arrow-btn';
          btnNext.onclick = () => doChangeMap(next.level, next.sub, btnNext);
        }
      } else {
        btnNext.style.visibility = 'hidden';
      }
    }

    // Call map change API with 5 seconds lock
    async function doChangeMap(targetLevel, targetSub, btn) {
      if (uiLocked) return;
      if (isRepairing) stopRepair();

      setUiLocked(true);

      let countdown = 5;
      const origText = btn.innerHTML;
      btn.innerHTML = `⏳ ${countdown}`;
      const countInterval = setInterval(() => {
        countdown--;
        if (countdown > 0) btn.innerHTML = `⏳ ${countdown}`;
      }, 1000);

      setTimeout(async () => {
        clearInterval(countInterval);
        const token = localStorage.getItem('sp_token');
        try {
          const res = await fetch(ROOT + '/api/maps/change', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
              'X-Requested-With': 'XMLHttpRequest'
            },
            body: JSON.stringify({ targetLevel, targetSub })
          });
          const d = await res.json();
          if (d.success) {
            currentMapLevel = targetLevel;
            currentMapSub = targetSub;
            localStorage.setItem('sp_current_map', currentMapLevel);
            const ip = getNpcInfoPanel(); if (ip) ip.style.display = 'none';
            foundNpc = null;
            setupIsland(currentMapLevel);
            await fetchMapNpcs();
            updateMapNavigationButtons();
            checkAdmiralSpawns();
          } else {
            toast(d.error || t('map_change_failed'), 3000);
            updateMapNavigationButtons();
          }
        } catch(e) {
          logError('map:change', e);
          if (window.isNetworkError && window.isNetworkError(e)) {
            if (window.startOfflineTimer) window.startOfflineTimer();
            setUiLocked(false);
            return;
          }
          currentMapLevel = targetLevel;
          currentMapSub = targetSub;
          localStorage.setItem('sp_current_map', currentMapLevel);
          const ip2 = getNpcInfoPanel(); if (ip2) ip2.style.display = 'none';
          foundNpc = null;
          setupIsland(currentMapLevel);
          updateMapNavigationButtons();
          checkAdmiralSpawns();
        } finally {
          setUiLocked(false);
        }
      }, 5000);
    }

    function byId(id) { return document.getElementById(id); }

    function drawStats() {
      const el = (id) => byId(id);
      const setText = (id, txt) => { const e = el(id); if (e) e.innerText = txt; };
      const setStyle = (id, prop, val) => { const e = el(id); if (e) e.style[prop] = val; };
      const setHtml = (id, html) => { const e = el(id); if (e) e.innerHTML = html; };

      setText('p-gold', fmt(player.gold));
      setText('p-pearl', fmt(player.pearl));
      setText('p-elp', fmt(player.elite_points || player.elp || 0));
      setText('p-name', player.display_name || player.username || t('captain'));

      const badgeId = player.rankBadge || 13;
      setHtml('p-rank-box', `<img src="assets/ui/rank/rank${badgeId}.png" alt="${player.rankName || 'Rank'}" title="${player.rankName || 'Rank'}" />`);

      const vipB = document.getElementById('vip-badge');
      if (vipB) {
        var vipActive = !!(player.vip_until && new Date(player.vip_until) > new Date());
        if (vipActive) {
          vipB.className = 'vip-badge on';
          var daysLeft = Math.ceil((new Date(player.vip_until) - new Date()) / 86400000);
          vipB.innerHTML = '<img src=\"assets/ui/vip-ikon.png\" class=\"vip-icon\" alt=\"\"> VIP \u00b7 ' + daysLeft + ' ' + t('daily_day');
        } else {
          vipB.className = 'vip-badge off';
          vipB.innerHTML = '<img src=\"assets/ui/vip-ikon.png\" class=\"vip-icon\" alt=\"\"> ' + t('vip_status_off');
        }
      }

      const pct = Math.max(0, Math.min(100, (player.hp / player.max_hp) * 100));
      const hpBar = el('p-hp-bar');
      if (hpBar) {
        hpBar.style.width = pct + '%';
        hpBar.className = 'hp-bar-fill';
        if (pct <= 25) hpBar.classList.add('critical');
        else if (pct <= 50) hpBar.classList.add('low');
        else if (pct <= 75) hpBar.classList.add('medium');
      }
      setText('p-hp-text', `${fmt(player.hp)} / ${fmt(player.max_hp)} HP`);

      const xpNext = player.xpNext || 8000;
      setText('p-lvl-lbl', `${player.level} LVL`);
      const xpPct = Math.max(0, Math.min(100, (player.xp / xpNext) * 100));
      setStyle('p-lvl-fill', 'width', xpPct + '%');
      setText('p-lvl-pct', `${fmt(player.xp)} / ${fmt(xpNext)}`);

      updateRepairButton();
      updatePvpLock();
      updateQuestIcon();
    }

    function updateRepairButton() {
      const btn = document.getElementById('btn-tamir');
      if (!btn) return;
      const full = (player.hp || 0) >= (player.max_hp || 1000);
      if (full) {
        btn.disabled = true;
        btn.innerHTML = "✅ " + t('btn_repair');
        return;
      }
      const remainingMs = repairCooldownEnd - Date.now();
      if (remainingMs > 0) {
        btn.disabled = true;
        const secs = Math.ceil(remainingMs / 1000);
        btn.innerHTML = "⏳ " + secs + "s";
      } else if (isRepairing) {
        btn.disabled = false;
        btn.innerHTML = "🔧 " + t('btn_stop_repair');
      } else {
        btn.disabled = false;
        btn.innerHTML = "🔨 " + t('btn_repair');
      }
    }

    function setupIsland(mapLvl) {
      const island = document.getElementById('island-bg');
      if (!island) return;
      
  const islandFiles = {
    1: { src: 'assets/effects/island/images/ada-01.png', bottom: '5px', left: '5px', w: '100px' },
    2: { src: 'assets/effects/island/images/ada-11.png', bottom: '5px', left: '5px', w: '150px' },
    3: { src: 'assets/effects/island/images/ada-03.png', bottom: '5px', left: '5px', w: '100px' },
    4: { src: 'assets/effects/island/images/ada-16.png', bottom: '5px', left: '5px', w: '150px' },
    5: { src: 'assets/effects/island/images/ada-05.png', bottom: '5px', left: '5px', w: '100px' },
    6: { src: 'assets/effects/island/images/ada-13.png', bottom: '5px', left: '5px', w: '150px' },
    7: { src: 'assets/effects/island/images/ada-02.png', bottom: '5px', left: '5px', w: '100px' },
    8: { src: 'assets/effects/island/images/ada-15.png', bottom: '5px', left: '5px', w: '150px' },
    9: { src: 'assets/effects/island/images/ada-09.png', bottom: '5px', left: '5px', w: '100px' },
    10: { src: 'assets/effects/island/images/ada-10.png', bottom: '5px', left: '5px', w: '100px' }
      };
      
      const cfg = islandFiles[mapLvl];
      if (cfg) {
        island.src = cfg.src;
        island.style.display = 'block';
        island.style.width = cfg.w;
        island.style.top = 'auto';
        island.style.bottom = 'auto';
        island.style.left = 'auto';
        island.style.right = 'auto';
        if (cfg.top) island.style.top = cfg.top;
        if (cfg.bottom) island.style.bottom = cfg.bottom;
        if (cfg.left) island.style.left = cfg.left;
        if (cfg.right) island.style.right = cfg.right;
      } else {
        island.style.display = 'none';
      }
    }

    // Fetch active NPCs for the current map
    async function fetchMapNpcs() {
      const token = localStorage.getItem('sp_token');
      try {
        const res = await fetch(ROOT + '/api/maps/npcs', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const d = await res.json();
        mapNpcs = d.npcs || {};
        mapBoss = d.bossData || null;
      } catch(e) {
        logError('map:npcs', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
        mapNpcs = {};
        mapBoss = null;
      }
    }

    var knownAdmiralSpawns = new Set();
    var admiralNotifTimer = null;
    var admiralSpawnsInitialized = false;

    // Check for NEW admiral spawns within ±1 map
    async function checkAdmiralSpawns() {
      const token = localStorage.getItem('sp_token');
      if (!token) return;
      try {
        const res = await fetch(ROOT + '/api/maps/admiral-spawns', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        const spawns = data.spawns || [];
        const relevant = spawns.filter(s => Math.abs(parseInt(s.map_level) - currentMapLevel) <= 1);
        const el = document.getElementById('admiral-notif');
        if (!el) return;

        // First call: just populate known set, don't show notifications
        if (!admiralSpawnsInitialized) {
          knownAdmiralSpawns = new Set(spawns.map(s => `${s.map_level}-${s.spawned_sub_map}`));
          admiralSpawnsInitialized = true;
          return;
        }

        // Find newly appeared spawns
        const newSpawns = relevant.filter(s => !knownAdmiralSpawns.has(`${s.map_level}-${s.spawned_sub_map}`));
        // Update known set with all current spawns
        knownAdmiralSpawns = new Set(spawns.map(s => `${s.map_level}-${s.spawned_sub_map}`));

        if (newSpawns.length > 0) {
          el.style.display = 'block';
          el.textContent = '';
          newSpawns.forEach((s, i) => {
            if (i > 0) el.appendChild(document.createElement('br'));
            el.appendChild(document.createTextNode('⚓ ' + t('admiral_appeared').replace('{map}', s.map_level).replace('{sub}', s.spawned_sub_map).replace('{name}', s.name)));
          });
          if (admiralNotifTimer) clearTimeout(admiralNotifTimer);
          admiralNotifTimer = setTimeout(() => { el.style.display = 'none'; }, 20000);
        }
      } catch (e) {
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }
    }

    // Fetch live backend player metrics via JWT
    async function loadData() {
      const token = localStorage.getItem('sp_token');
      if (!token) return;

      // Aktif savaş kontrolü
      try {
        const activeRes = await fetch(ROOT + '/api/combat/active', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (activeRes.ok) {
          const activeData = await activeRes.json();
          if (activeData.active) {
            // Temizlik yapalım
            ['sp_combat_is_tower', 'sp_combat_tower_id', 'sp_combat_is_weekly_boss', 'sp_combat_is_tiamat', 'sp_combat_is_pvp', 'sp_current_target_name', 'sp_current_target_img'].forEach(k => localStorage.removeItem(k));
            
            localStorage.setItem('sp_current_map', activeData.mapLevel || 1);
            if (activeData.isWeeklyBoss) {
              localStorage.setItem('sp_combat_is_weekly_boss', 'true');
            } else if (activeData.isTiamat) {
              localStorage.setItem('sp_combat_is_tiamat', 'true');
            } else if (activeData.isTower) {
              localStorage.setItem('sp_combat_is_tower', 'true');
              localStorage.setItem('sp_combat_tower_id', activeData.towerId);
            } else if (activeData.isPvP) {
              localStorage.setItem('sp_combat_is_pvp', 'true');
              localStorage.setItem('sp_current_target_name', activeData.npcName || 'Rakip');
              const pvpFightImg = activeData.fullImg ? activeData.fullImg.replace(/\/7\.png$/, '/1.png') : 'assets/ships/elitship/default/1.png';
              localStorage.setItem('sp_current_target_img', pvpFightImg);
              goTo('fight-pvp.html');
              return;
            } else if (activeData.isAdmiral) {
              localStorage.setItem('sp_current_target_name', activeData.npcName || t('admiral'));
              localStorage.setItem('sp_current_target_img', activeData.fullImg || '');
            } else {
              localStorage.setItem('sp_current_target_name', activeData.npcName || 'Canavar');
              
              // NPC resim yolunu isimden belirle
              const mapLvl = activeData.mapLevel || 1;
              const frontKey = getNpcFrontKey(activeData.npcName);
              const imgUrl = `assets/ships/npcc/map${mapLvl}/${frontKey}.swf/images/7.png`;
              localStorage.setItem('sp_current_target_img', imgUrl);
            }
            goTo('fight.html');
            return;
          }
        }
      } catch (e) {
        logError('map:active-fight', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
      }

      try {
        const res = await fetch(ROOT + '/api/player/panel', { 
          headers: { 'Authorization': `Bearer ${token}` } 
        });
        const d = await res.json();
        if (d.success) {
          player = d.player;
          if (typeof Auth !== 'undefined' && Auth.setPlayer) Auth.setPlayer(d.player);
        }
      } catch(e) {
        logError('map:player', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
        let savedPlayer = {};
        try { savedPlayer = JSON.parse(localStorage.getItem('sp_player') || '{}'); } catch(e2) {}
        player = {
          username: savedPlayer.username || (t('pirate') + ' ' + t('captain')),
          level: savedPlayer.level || 2,
          gold: savedPlayer.gold || 450000,
          pearl: savedPlayer.pearl || 1400,
          elite_points: savedPlayer.elite_points || 4501908,
          tier: 1, xp: savedPlayer.xp || 4620,
          xpNext: savedPlayer.xpNext || 8000,
          hp: savedPlayer.hp || 5800,
          max_hp: savedPlayer.max_hp || 14500,
          rankBadge: savedPlayer.rankBadge || 13,
          vip_until: savedPlayer.vip_until || null,
          activeQuestId: null,
          activeQuestId2: null,
          hasActiveQuest: false,
          hasRedeemableQuest: false,
          questsAvailable: true
        };
      }
      updatePvpLock();
      updateQuestIcon();

      // Fetch map position separately so a failure here doesn't lose player data
      try {
        const mapRes = await fetch(ROOT + '/api/maps', { 
          headers: { 'Authorization': `Bearer ${token}` } 
        });
        const mData = await mapRes.json();
        currentMapLevel = mData.currentMapLevel || 1;
        currentMapSub = mData.currentMapSub || 1;
        tiamatAvailable = mData.tiamatAvailable || false;
        tiamatRespawnAt = mData.tiamatRespawnAt || null;
      } catch(e) {
        logError('map:fetch', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
        currentMapLevel = parseInt(localStorage.getItem('sp_current_map')) || 1;
        currentMapSub = currentMapLevel <= 4 ? 1 : 1;
      }

      drawStats();
      setupIsland(currentMapLevel);
      localStorage.setItem('sp_current_map', currentMapLevel);
      await fetchMapNpcs();
      updateMapNavigationButtons();
      updateTiamatButton();
      checkAdmiralSpawns();
      setInterval(checkAdmiralSpawns, 15000);

      // Trigger ambient sound
      const audio = document.getElementById('audio-sea');
      if (audio) {
        audio.volume = 0.15;
        if (localStorage.getItem('sp_setting_sound') !== 'false') {
          audio.play().catch(err => {});
        } else {
          audio.pause();
        }
      }
      if (typeof readyNow === 'function') readyNow();
      if (typeof maybeResumeAutoFarm === 'function') maybeResumeAutoFarm();
    }

    // "NPC ARA" click handler (3-second delay, locks UI, picks NPC)
    if (!btnSearch) logError('map:btn-search', new Error('btn-search element not found'));
    else btnSearch.addEventListener('click', async () => {
      if (typeof stopAutoFarm === 'function' && sessionStorage.getItem('sp_autofarm_active') === '1') {
        stopAutoFarm(null, true);
      }
      if (uiLocked && !foundNpc) return;
      if (isRepairing) stopRepair();

      // Top kontrolü — top yoksa NPC aranamaz
      const token = localStorage.getItem('sp_token');
      try {
        const checkRes = await fetch(ROOT + '/api/player/cannons/check', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const checkData = await checkRes.json();
        if (!checkData.hasCannons) {
          document.getElementById('nocannon-modal').style.display = 'flex';
          return;
        }
      } catch(e) {
        logError('map:cannons-check', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
          return;
        }
      }

      const keys = Object.keys(mapNpcs);
      if (keys.length === 0) {
        toast(t('search_failed'));
        return;
      }

      setUiLocked(true);
      btnSearch.classList.add('searching');
      let countdown = 3;
      btnSearch.innerText = `${t('searching')} (${countdown})`;

      const countInterval = setInterval(() => {
        countdown--;
        if (countdown > 0) btnSearch.innerText = `${t('searching')} (${countdown})`;
      }, 1000);

      setTimeout(() => {
        clearInterval(countInterval);
        const roll = Math.random() * 100;
        let selectedNpc = null;
        let frontKey = '';

        if (mapBoss !== null && Math.random() < 0.15) {
          selectedNpc = mapBoss;
          frontKey = 'boss';
        } else {
          if (roll < 45) {
            frontKey = keys[0];
            selectedNpc = mapNpcs[frontKey];
          } else if (roll < 80) {
            frontKey = keys[1] || keys[0];
            selectedNpc = mapNpcs[frontKey];
          } else {
            frontKey = keys[2] || keys[1] || keys[0];
            selectedNpc = mapNpcs[frontKey];
          }
        }

        if (!selectedNpc) {
          btnSearch.innerText = t('btn_search');
          btnSearch.classList.remove('searching');
          setUiLocked(false);
          return;
        }

        foundNpc = {
          id: Math.floor(Math.random() * 9000) + 1,
          name: selectedNpc.name,
          hp: selectedNpc.hp,
          damage: selectedNpc.damage,
          gold: selectedNpc.gold || 0,
          pearl: selectedNpc.pearl || 0,
          xp: selectedNpc.xp || 0,
          isBoss: !!selectedNpc.isAdmiral,
          frontKey: frontKey,
          tier: selectedNpc.tier || (selectedNpc.isAdmiral ? 3 : 1),
          img: selectedNpc.isAdmiral ? selectedNpc.img : `assets/ships/npcc/map${currentMapLevel}/${frontKey || 'default'}.swf/images/7.png`
        };

        const nameEl = document.getElementById('npc-panel-name');
        nameEl.innerText = foundNpc.name;
        nameEl.className = foundNpc.isBoss ? "npc-name-text boss" : "npc-name-text";

        document.getElementById('npc-panel-img').src = foundNpc.img;
        document.getElementById('npc-panel-hp').innerText = `${fmt(foundNpc.hp)} HP`;
        document.getElementById('npc-panel-dmg').innerText = `${fmt(foundNpc.damage)} ${t('lbl_damage')}`;

        const lootBox = document.getElementById('npc-panel-loot-box');
        lootBox.innerHTML = '';
        if (foundNpc.gold > 0) {
          lootBox.innerHTML += `<div class="loot-item"><img src="assets/ui/gold.png" class="loot-icon" /> <span class="loot-val gold">${fmt(foundNpc.gold)}</span></div>`;
        }
        if (foundNpc.pearl > 0) {
          lootBox.innerHTML += `<div class="loot-item"><img src="assets/ui/pearl.png" class="loot-icon" /> <span class="loot-val pearl">${fmt(foundNpc.pearl)}</span></div>`;
        }
        if (foundNpc.xp > 0) {
          lootBox.innerHTML += `<div class="loot-item"><span class="loot-star">⭐</span> <span class="loot-val">${fmt(foundNpc.xp)} XP</span></div>`;
        }
        if (lootBox.innerHTML === '') lootBox.innerText = t('lbl_loot_none');

        const ip3 = getNpcInfoPanel(); if (ip3) ip3.style.display = 'flex';
        
        btnSearch.innerText = t('btn_search');
        btnSearch.classList.remove('searching');
        // Only search + attack buttons enabled, everything else locked
        setNpcFoundLocked();

        const audio = document.getElementById('audio-sea');
        if (audio && audio.paused && localStorage.getItem('sp_setting_sound') !== 'false') {
          audio.play().catch(e => {});
        }
      }, 3000);
    });

    function setNpcFoundLocked() {
      // Re-enable only the search button and attack button
      const btnSearchEl = document.getElementById('btn-search');
      if (btnSearchEl) {
        btnSearchEl.disabled = false;
        btnSearchEl.style.opacity = '1';
        btnSearchEl.style.cursor = 'pointer';
      }
      const btnSalEl = document.getElementById('btn-saldır-trigger');
      if (btnSalEl) {
        btnSalEl.disabled = false;
        btnSalEl.style.opacity = '1';
        btnSalEl.style.cursor = 'pointer';
        btnSalEl.style.pointerEvents = 'auto';
      }
    }

    function closeNoCannon() {
      document.getElementById('nocannon-modal').style.display = 'none';
    }
    document.addEventListener('DOMContentLoaded', () => {
      const ncEquipBtn = document.getElementById('nocannon-goto-equip');
      if (ncEquipBtn) ncEquipBtn.addEventListener('click', () => goTo('equipment.html'));
      const ncCloseBtn = document.getElementById('nocannon-close');
      if (ncCloseBtn) ncCloseBtn.addEventListener('click', closeNoCannon);
    });

    // Start normal NPC battle
    let admiralWarningResolve = null;

    function showAdmiralWarning(playerLevel, mapLevel) {
      return new Promise(resolve => {
        const modal = document.getElementById('admiral-warning-modal');
        const textEl = document.getElementById('admiral-warning-text');
        if (!modal || !textEl) { resolve(true); return; }
        textEl.innerHTML = `<div style="margin-bottom:6px;">💰 <span data-i18n="reward_warning_line1">Bu harita artık sana fazla kolay.</span></div>
          <div><span data-i18n="reward_warning_line2">Yeni oyuncuların güçlenmesine izin verebilirsin.</span></div>
          <div style="margin-top:10px;color:var(--txt-d);font-size:0.7rem;">${t('lvl')} ${playerLevel} → ${t('map')} ${mapLevel}</div>`;
        modal.style.display = 'flex';
        admiralWarningResolve = resolve;
      });
    }

    // Admiral warning modal button handlers
    const admWarnClose = document.getElementById('btn-close-admiral-warning');
    const admWarnCancel = document.getElementById('btn-admiral-warning-cancel');
    const admWarnContinue = document.getElementById('btn-admiral-warning-continue');
    function closeAdmiralWarning(result) {
      const modal = document.getElementById('admiral-warning-modal');
      if (modal) modal.style.display = 'none';
      if (admiralWarningResolve) { admiralWarningResolve(result); admiralWarningResolve = null; }
    }
    if (admWarnClose) admWarnClose.addEventListener('click', () => closeAdmiralWarning(false));
    if (admWarnCancel) admWarnCancel.addEventListener('click', () => closeAdmiralWarning(false));
    if (admWarnContinue) admWarnContinue.addEventListener('click', () => closeAdmiralWarning(true));

    const btnSal = document.getElementById('btn-saldır-trigger');
    if (btnSal) btnSal.addEventListener('click', async () => {
      if (!foundNpc) return;
      if (isRepairing) stopRepair();
      
      if (foundNpc.isBoss && (foundNpc.name || '').startsWith('Admiral') && currentMapLevel <= 5) {
        const pLevel = player.level || 1;
        if (pLevel >= 10) {
          const proceed = await showAdmiralWarning(pLevel, currentMapLevel);
          if (!proceed) return;
        }
      }
      
      localStorage.setItem('sp_current_map', currentMapLevel);
      localStorage.setItem('sp_current_target_name', foundNpc.name);
      localStorage.setItem('sp_current_target_img', foundNpc.img);
      localStorage.setItem('sp_current_target_hp', foundNpc.hp);
      localStorage.setItem('sp_current_target_maxHp', foundNpc.hp);
      localStorage.setItem('sp_current_target_dmg', foundNpc.damage);
      localStorage.setItem('sp_current_target_gold', foundNpc.gold);
      localStorage.setItem('sp_current_target_pearl', foundNpc.pearl);
      localStorage.setItem('sp_current_target_xp', foundNpc.xp);
      localStorage.setItem('sp_current_target_tier', foundNpc.tier);

      goTo(`fight.html?npcId=${foundNpc.id}&map=${currentMapLevel}&submap=${currentMapSub}`);
    });

    // Weekly Boss Modal Triggers
    const bossModal = document.getElementById('boss-modal');
    
    async function loadBossLeaderboard() {
      // Cache weekly boss rewards from server
      if (!bossRewardsCache) {
        try {
          const token = localStorage.getItem('sp_token');
          const r = await fetch(ROOT + '/api/combat/boss-rewards', {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          bossRewardsCache = await r.json();
        } catch(e) {
          logError('map:boss-rewards', e);
          if (window.isNetworkError && window.isNetworkError(e)) {
            if (window.startOfflineTimer) window.startOfflineTimer();
          }
          bossRewardsCache = {};
        }
      }

      const listEl = document.getElementById('boss-ranking-list');
      const infoEl = document.getElementById('boss-modal-status-info');
      const atkBtn = document.getElementById('btn-boss-saldır-real');
      
      listEl.innerHTML = `<div class="boss-ranking-empty">${t('ranking_loading')}</div>`;
      
      const token = localStorage.getItem('sp_token');
      try {
        const res = await fetch(ROOT + '/api/combat/boss/status', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        
        // Update status info
        const canAttack = data.canAttack;
        const myDmg = data.weeklyDamage || 0;
        
        let cdText = '';
        if (data.countdownDays > 0) {
          cdText = data.countdownDays + 'd ' + data.countdownHours + 'h';
        } else {
          cdText = data.countdownHours + 'h';
        }
        let statusHtml = t('daily_boss_attack', { countdown: cdText });
        if (myDmg > 0) {
          statusHtml += `<br>🎯 ${t('lbl_damage')}: <b class="boss-my-dmg">${fmt(myDmg)}</b>`;
        }
        if (!canAttack) {
          statusHtml += `<br><span class="boss-attack-done">${t('boss_already_attacked')}</span>`;
        }
        infoEl.innerHTML = statusHtml;
        
        // Update attack button
        if (!canAttack) {
          atkBtn.disabled = true;
          atkBtn.innerHTML = '❌ ' + t('already_attacked');
        } else {
          atkBtn.disabled = false;
          atkBtn.innerHTML = '<img src="assets/ui/actionmenu/attack.png" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;">' + t('text_attack');
        }
        
        // Render leaderboard
        const lb = data.leaderboard || [];
        
        // Always show at least 10 rows to keep top 10 rewards visible, and up to 100 rows
        const totalRowsToShow = Math.max(10, Math.min(100, lb.length));
        
        let html = `
          <div class="boss-ranking-header" style="display: grid; grid-template-columns: 1.5fr 1fr 1.7fr; align-items: center; font-weight: 700; color: var(--gold-p); border-bottom: 1px solid rgba(200, 150, 42, 0.3); padding-bottom: 6px; margin-bottom: 6px; font-size: 0.65rem;">
            <div>🏴‍☠️ ${t('top_pirates')}</div>
            <div style="text-align: right; padding-right: 6px;">🎯 ${t('lbl_damage')}</div>
            <div style="text-align: right;">🏆 ${t('reward_header')}</div>
          </div>
        `;
        
        for (let idx = 0; idx < totalRowsToShow; idx++) {
          const rank = idx + 1;
          let rankClass = '';
          let dmgColor = 'var(--txt)';
          if (rank === 1) { rankClass = 'boss-rank-1'; dmgColor = 'var(--gold-b)'; }
          else if (rank === 2) { rankClass = 'boss-rank-2'; dmgColor = '#c0c0c0'; }
          else if (rank === 3) { rankClass = 'boss-rank-3'; dmgColor = '#cd7f32'; }
          
          const entry = lb[idx];
          const username = entry ? (entry.username || '???') : '—';
          const dmg = entry ? parseInt(entry.weekly_boss_damage || 0) : 0;
          const dmgText = entry ? fmt(dmg) : '—';
          
          let rewardHtml = '';
          if (rank <= 10) {
            const rw = bossRewardsCache[rank] || {};
            const pearls = rw.pearls || 0;
            const ammo = rw.ammo || 0;
            
            const pearlFormatted = pearls.toLocaleString('en-US');
            const ammoFormatted = ammo.toLocaleString('en-US');
            
            rewardHtml = `
              <div style="display: flex; align-items: center; justify-content: flex-end; gap: 5px; font-size: 0.62rem;">
                <span style="display: inline-flex; align-items: center; gap: 1px; color: #a78bfa; font-weight: 600;">
                  <img src="assets/ui/pearl.png" style="width: 10px; height: 10px; vertical-align: middle;">${pearlFormatted}
                </span>
                <span style="color: #f97316; font-weight: 500;">
                  ${t('boss_weekly_reward', { ammo: ammoFormatted })}
                </span>
              </div>
            `;
          } else {
            rewardHtml = `<div style="color: var(--txt-d); font-size: 0.65rem; text-align: right; padding-right: 10px;">-</div>`;
          }
          
          html += `<div class="boss-ranking-item">
            <div style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 4px;">
              <span class="boss-rank-badge ${rankClass}">${rank}.</span> ${username}
            </div>
            <div style="color: ${entry ? dmgColor : 'var(--txt-d)'}; font-weight: 600; text-align: right; padding-right: 6px;">${dmgText}</div>
            ${rewardHtml}
          </div>`;
        }
        listEl.innerHTML = html;
      } catch(e) {
        logError('map:boss-leaderboard', e);
        if (window.isNetworkError && window.isNetworkError(e)) {
          if (window.startOfflineTimer) window.startOfflineTimer();
        }
        infoEl.innerHTML = '⚠️ ' + t('connection_failed');
        listEl.innerHTML = `<div class="boss-ranking-empty" style="color:var(--gold);">${t('ranking_error')}</div>`;
      }
    }
    
    const btnBossTrigger = document.getElementById('btn-weekly-boss-trigger');
    if (btnBossTrigger) btnBossTrigger.addEventListener('click', (e) => {
      e.preventDefault();
      if (uiLocked) return;
      if (isRepairing) stopRepair();
      bossModal.style.display = 'flex';
      loadBossLeaderboard();
    });

    const btnCloseBoss = document.getElementById('btn-close-boss-modal');
    if (btnCloseBoss) btnCloseBoss.addEventListener('click', () => {
      bossModal.style.display = 'none';
    });

    const btnBossSal = document.getElementById('btn-boss-saldır-real');
    if (btnBossSal) btnBossSal.addEventListener('click', () => {
      if (btnBossSal.disabled) return;
      bossModal.style.display = 'none';
      localStorage.setItem('sp_combat_is_weekly_boss', 'true');
      setTimeout(() => {
        goTo('fight.html');
      }, 800);
    });

    // TIAMAT MODAL
    const tiamatModal = document.getElementById('tiamat-modal');
    
    function updateTiamatButton() {
      const btn = document.getElementById('btn-tiamat-trigger');
      if (!btn) return;
      btn.style.display = (currentMapLevel === 10 && tiamatAvailable) ? 'flex' : 'none';
    }

    const btnTiamatTrigger = document.getElementById('btn-tiamat-trigger');
    if (btnTiamatTrigger) btnTiamatTrigger.addEventListener('click', (e) => {
      e.preventDefault();
      if (uiLocked) return;
      if (isRepairing) stopRepair();
      tiamatModal.style.display = 'flex';
    });

    const btnCloseTiamat = document.getElementById('btn-close-tiamat-modal');
    if (btnCloseTiamat) btnCloseTiamat.addEventListener('click', () => {
      tiamatModal.style.display = 'none';
    });

    const btnTiamatSal = document.getElementById('btn-tiamat-saldir');
    if (btnTiamatSal) btnTiamatSal.addEventListener('click', () => {
      tiamatModal.style.display = 'none';
      localStorage.setItem('sp_combat_is_tiamat', 'true');
      localStorage.setItem('sp_current_map', currentMapLevel);
      setTimeout(() => {
        goTo('fight.html');
      }, 800);
    });

    function updateQuestIcon() {
      const img = document.querySelector('#btn-quest-trigger img.action-card-icon');
      if (!img) return;
      let src;
      if (player.hasRedeemableQuest) {
        src = 'assets/ui/ikon/images/4_quest_indicator_redeemable.png';
      } else if (player.hasActiveQuest) {
        src = 'assets/ui/ikon/images/3_quest_indicator_not_yet_redeemable.png';
      } else if (player.questsAvailable === false) {
        src = 'assets/ui/ikon/images/1_quest_indicator_not_available.png';
      } else {
        src = 'assets/ui/ikon/images/6_quest_indicator_available.png';
      }
      if (img.src.indexOf(src) === -1) {
        img.src = src;
      }
    }

    // PVP ARENA REDIRECT
    const btnPvpTrigger = document.getElementById('btn-pvp-trigger');
    const pvpLockOverlay = document.getElementById('pvp-lock-overlay');
    function updatePvpLock() {
      if (!btnPvpTrigger || !pvpLockOverlay) return;
      const locked = (player.level || 0) < 10;
      btnPvpTrigger.classList.toggle('locked', locked);
      pvpLockOverlay.style.display = locked ? '' : 'none';
    }
    if (btnPvpTrigger) {
      btnPvpTrigger.addEventListener('click', (e) => {
        e.preventDefault();
        if (uiLocked) return;
        if ((player.level || 0) < 10) return;
        if (isRepairing) stopRepair();
        goTo('pvp.html');
      });
    }

    // Repair action functions with ticking / sounds / GDD alignment
    function setRepairCooldown(ms = 2000) {
      if (repairCooldownTimer) clearInterval(repairCooldownTimer);
      repairCooldownEnd = Date.now() + ms;
      updateRepairButton();

      repairCooldownTimer = setInterval(() => {
        if (Date.now() >= repairCooldownEnd) {
          clearInterval(repairCooldownTimer);
          repairCooldownTimer = null;
          repairCooldownEnd = 0;
          updateRepairButton();
        } else {
          updateRepairButton();
        }
      }, 200);
    }

    function stopRepair(skipCooldown = false) {
      if (!isRepairing) return;
      clearInterval(repairInterval);
      repairInterval = null;
      isRepairing = false;

      const audRepair = document.getElementById('audio-repair');
      if (audRepair) {
        audRepair.loop = false;
        audRepair.pause();
        audRepair.currentTime = 0;
      }

      if (!skipCooldown && (player.hp || 0) < (player.max_hp || 1000)) {
        setRepairCooldown(2000);
      } else {
        updateRepairButton();
      }
    }

    async function startRepair() {
      if (uiLocked) return;
      if ((player.hp || 0) >= (player.max_hp || 1000)) return;
      if (isRepairing) return;
      if (repairCooldownEnd > Date.now()) return;

      isRepairing = true;
      setRepairCooldown(2000);

      const audRepair = document.getElementById('audio-repair');
      if (audRepair && localStorage.getItem('sp_setting_sound') !== 'false') {
        audRepair.volume = 0.25;
        audRepair.loop = true;
        audRepair.play().catch(e => {});
      }

      await doRepairStep();
      
      if (isRepairing && player.hp < player.max_hp) {
        repairInterval = setInterval(async () => {
          await doRepairStep();
        }, 1000);
      }
    }

    async function doRepairStep() {
      if (!isRepairing) return;

      const token = localStorage.getItem('sp_token');
      try {
        const res = await fetch(ROOT + '/api/player/repair', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + token,
            'X-Requested-With': 'XMLHttpRequest'
          }
        });
        const d = await res.json();
        if (!isRepairing) return;
        if (d.hp !== undefined) {
          player.hp = d.hp;
          player.max_hp = d.max_hp;
          drawStats();
          if (d.full || d.hp >= d.max_hp) {
            stopRepair(true);
          }
        } else if (res.status === 429) {
          // Server repair rate-limit
        } else {
          stopRepair(true);
          toast(t('repair_failed'));
        }
      } catch(e) {
        stopRepair(true);
        toast(t('repair_connection_error'));
      }
    }

    const btnTamir = document.getElementById('btn-tamir');
    if (btnTamir) btnTamir.addEventListener('click', () => {
      if (btnTamir.disabled || repairCooldownEnd > Date.now()) return;
      if (isRepairing) {
        stopRepair();
      } else {
        startRepair();
      }
    });

    // Check last battle results
    localStorage.removeItem('sp_lastBattle');

    // Clean up stale combat state from previous sessions
    ['sp_current_target_name','sp_current_target_img','sp_current_target_hp','sp_current_target_maxHp','sp_current_target_dmg','sp_current_target_gold','sp_current_target_pearl','sp_current_target_xp','sp_current_target_tier','sp_combat_is_weekly_boss','sp_combat_is_pvp','sp_combat_is_tiamat'].forEach(k => localStorage.removeItem(k));

    /* ══════════════════════════════════════════════
       GÜNLÜK OTO FARM SİSTEMİ (Yalnızca Ekran Açıkken)
       - Bulunduğu haritadaki normal NPC'yi, gülleyi,
         barut/zırhı ve oto can basma % eşiğini seçer.
       - Günlük kota sunucuda (/api/player/autofarm/*) tutulur.
    ══════════════════════════════════════════════ */
    const AF_CFG_KEY = 'sp_autofarm_cfg';
    const AF_ACTIVE_KEY = 'sp_autofarm_active';
    const AF_KILLS_KEY = 'sp_autofarm_kills';
    const AF_REM_KEY = 'sp_autofarm_rem';

    let afStatusCache = null;
    let afDraft = loadAutoFarmCfg();
    let afLoopTimer = null;
    let afHeartbeatTimer = null;
    let afCountdownTimer = null;
    let afRemainingSec = 0;
    let afHeartbeatAnchor = 0;

    function loadAutoFarmCfg() {
      try {
        const parsed = JSON.parse(localStorage.getItem(AF_CFG_KEY) || '{}');
        return {
          targetKey: parsed.targetKey || 'all',
          targetName: parsed.targetName || '',
          prioritizeAdmiral: !!parsed.prioritizeAdmiral,
          ammoId: [1, 2, 3].includes(Number(parsed.ammoId)) ? Number(parsed.ammoId) : 1,
          useBarut: !!parsed.useBarut,
          useZirh: !!parsed.useZirh,
          repairBelowPct: [0, 30, 50, 70, 85].includes(Number(parsed.repairBelowPct)) ? Number(parsed.repairBelowPct) : 50,
          mapLevel: Number(parsed.mapLevel) || 0
        };
      } catch (_) {
        return { targetKey: 'all', targetName: '', prioritizeAdmiral: false, ammoId: 1, useBarut: false, useZirh: false, repairBelowPct: 50, mapLevel: 0 };
      }
    }

    function saveAutoFarmCfg(cfg) {
      localStorage.setItem(AF_CFG_KEY, JSON.stringify(cfg));
    }

    function formatAfTime(sec) {
      const s = Math.max(0, Math.floor(sec || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      if (h > 0) {
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
      }
      return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
    }

    function isAutoFarmActive() {
      return sessionStorage.getItem(AF_ACTIVE_KEY) === '1';
    }

    function updateAutoFarmUI(statusText) {
      const active = isAutoFarmActive();
      const btn = document.getElementById('btn-autofarm');
      const ico = document.getElementById('af-btn-ico');
      const lbl = document.getElementById('af-btn-lbl');
      const banner = document.getElementById('autofarm-banner');
      const stEl = document.getElementById('af-status-txt');
      const tmEl = document.getElementById('af-timer');
      const metaEl = document.getElementById('af-meta');

      if (btn) btn.classList.toggle('active', active);
      if (ico) ico.textContent = active ? '⏹' : '⚙️';
      if (lbl) lbl.textContent = active ? t('autofarm_stop') : t('autofarm_btn');
      if (banner) banner.style.display = active ? 'flex' : 'none';
      if (statusText && stEl) stEl.textContent = statusText;
      if (tmEl) tmEl.textContent = formatAfTime(afRemainingSec);
      if (metaEl) {
        const kills = parseInt(sessionStorage.getItem(AF_KILLS_KEY) || '0', 10) || 0;
        const cfg = loadAutoFarmCfg();
        const targetDisp = cfg.targetKey === 'all' ? t('autofarm_all_npcs') : (cfg.targetName || cfg.targetKey);
        metaEl.textContent = `☠️ ${kills} · ${targetDisp}`;
      }
    }

    async function fetchAutoFarmStatus() {
      const token = localStorage.getItem('sp_token');
      const res = await fetch(ROOT + '/api/player/autofarm/status', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if (!res.ok) throw new Error('autofarm status failed');
      const data = await res.json();
      afStatusCache = data;
      afRemainingSec = data.remainingSec || 0;
      sessionStorage.setItem(AF_REM_KEY, String(afRemainingSec));
      return data;
    }

    async function sendAutoFarmHeartbeat(elapsedSec) {
      if (!isAutoFarmActive()) return null;
      const token = localStorage.getItem('sp_token');
      try {
        const res = await fetch(ROOT + '/api/player/autofarm/heartbeat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token,
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify({ elapsedSec: Math.max(1, Math.min(30, Math.round(elapsedSec || 10))) })
        });
        if (!res.ok) return null;
        const data = await res.json();
        afRemainingSec = data.remainingSec || 0;
        sessionStorage.setItem(AF_REM_KEY, String(afRemainingSec));
        updateAutoFarmUI();
        if (data.exhausted) {
          stopAutoFarm(t('autofarm_err_time_up'));
        }
        return data;
      } catch (_) {
        return null;
      }
    }

    function clearAutoFarmTimers() {
      if (afLoopTimer) { clearTimeout(afLoopTimer); afLoopTimer = null; }
      if (afHeartbeatTimer) { clearInterval(afHeartbeatTimer); afHeartbeatTimer = null; }
      if (afCountdownTimer) { clearInterval(afCountdownTimer); afCountdownTimer = null; }
    }

    function stopAutoFarm(reason, silent) {
      clearAutoFarmTimers();
      sessionStorage.removeItem(AF_ACTIVE_KEY);
      if (isRepairing) stopRepair(true);
      updateAutoFarmUI();
      if (reason && !silent) toast(reason);
    }
    window.stopAutoFarm = stopAutoFarm;

    function startAutoFarmTimers() {
      clearAutoFarmTimers();
      afHeartbeatAnchor = Date.now();
      afCountdownTimer = setInterval(() => {
        if (!isAutoFarmActive()) { clearAutoFarmTimers(); return; }
        if (document.visibilityState === 'hidden') return;
        if (afRemainingSec > 0) afRemainingSec--;
        sessionStorage.setItem(AF_REM_KEY, String(afRemainingSec));
        const tmEl = document.getElementById('af-timer');
        if (tmEl) tmEl.textContent = formatAfTime(afRemainingSec);
        if (afRemainingSec <= 0) {
          stopAutoFarm(t('autofarm_err_time_up'));
        }
      }, 1000);

      afHeartbeatTimer = setInterval(() => {
        if (!isAutoFarmActive() || document.visibilityState === 'hidden') return;
        const now = Date.now();
        const elapsed = Math.max(1, Math.round((now - afHeartbeatAnchor) / 1000));
        afHeartbeatAnchor = now;
        sendAutoFarmHeartbeat(elapsed);
      }, 10000);
    }

    async function openAutoFarmModal() {
      const modal = document.getElementById('autofarm-modal');
      if (!modal) return;
      afDraft = loadAutoFarmCfg();
      // Başka haritadan kalma hedef anahtarı mevcut haritada yoksa 'all' seç
      if (afDraft.targetKey !== 'all' && !mapNpcs[afDraft.targetKey]) {
        afDraft.targetKey = 'all';
        afDraft.targetName = '';
      }

      modal.style.display = 'flex';
      const qVal = document.getElementById('af-quota-val');
      if (qVal) qVal.textContent = '...';

      try {
        await Promise.all([fetchAutoFarmStatus(), fetchMapNpcs()]);
      } catch (_) {
        toast(t('autofarm_load_err'));
        modal.style.display = 'none';
        return;
      }

      renderAutoFarmModal();
    }

    function renderAutoFarmModal() {
      const st = afStatusCache || { dailyLimitSec: 7200, remainingSec: 0, isVip: false, ammo: { 1: 0, 2: 0, 3: 0 }, items: { barut: 0, zirh: 0 }, hasCannons: false };
      const qLbl = document.getElementById('af-quota-label');
      const qVal = document.getElementById('af-quota-val');
      if (qLbl) {
        qLbl.innerHTML = st.isVip
          ? `<span class="af-stat-chip"><img src="assets/ui/vip-ikon.png" class="af-mini-ico" alt="" /> VIP · ${t('autofarm_daily_left')}</span>`
          : `⏱ ${t('autofarm_daily_left')}`;
      }
      if (qVal) {
        qVal.textContent = `${formatAfTime(st.remainingSec)} / ${formatAfTime(st.dailyLimitSec)}`;
        qVal.style.color = st.remainingSec > 0 ? '#58d68d' : '#ff6b6b';
      }

      // 1. Mevcut haritadaki normal NPC listesi
      const npcList = document.getElementById('af-npc-list');
      if (npcList) {
        npcList.innerHTML = '';
        const allOpt = document.createElement('div');
        allOpt.className = 'af-npc-opt' + (afDraft.targetKey === 'all' ? ' selected' : '');
        allOpt.innerHTML = `<div class="af-npc-opt-all-ico">🎯</div>
          <div class="af-npc-opt-info">
            <div class="af-npc-opt-name">${t('autofarm_all_npcs')}</div>
            <div class="af-npc-opt-sub">${t('page_map')} ${currentMapLevel}-${currentMapSub}</div>
          </div>`;
        allOpt.onclick = () => { afDraft.targetKey = 'all'; afDraft.targetName = ''; renderAutoFarmModal(); };
        npcList.appendChild(allOpt);

        Object.keys(mapNpcs).forEach((frontKey) => {
          const n = mapNpcs[frontKey];
          if (!n) return;
          const imgPath = `assets/ships/npcc/map${currentMapLevel}/${frontKey}.swf/images/7.png`;
          const item = document.createElement('div');
          item.className = 'af-npc-opt' + (afDraft.targetKey === frontKey ? ' selected' : '');
          const statParts = [
            `<span class="af-stat-chip">❤️ ${fmt(n.hp)}</span>`,
            `<span class="af-stat-chip"><img src="assets/ui/actionmenu/attack.png" class="af-mini-ico" alt="" /> ${fmt(n.damage)}</span>`
          ];
          if (n.gold > 0) statParts.push(`<span class="af-stat-chip" style="color:#f1c40f;"><img src="assets/ui/gold.png" class="af-mini-ico" alt="" /> ${fmt(n.gold)}</span>`);
          if (n.pearl > 0) statParts.push(`<span class="af-stat-chip" style="color:#85d8ff;"><img src="assets/ui/pearl.png" class="af-mini-ico" alt="" /> ${fmt(n.pearl)}</span>`);
          item.innerHTML = `<img src="${imgPath}" alt="" />
            <div class="af-npc-opt-info">
              <div class="af-npc-opt-name">${n.name}</div>
              <div class="af-npc-opt-sub">${statParts.join('')}</div>
            </div>`;
          item.onclick = () => { afDraft.targetKey = frontKey; afDraft.targetName = n.name; renderAutoFarmModal(); };
          npcList.appendChild(item);
        });
      }

      // 1b. Amiral önceliği anahtarı
      const admToggle = document.getElementById('af-admiral-toggle');
      const admSub = document.getElementById('af-admiral-sub');
      const admIco = document.getElementById('af-admiral-ico');
      if (admToggle) {
        admToggle.classList.toggle('selected', !!afDraft.prioritizeAdmiral);
        admToggle.onclick = () => {
          afDraft.prioritizeAdmiral = !afDraft.prioritizeAdmiral;
          renderAutoFarmModal();
        };
      }
      if (admIco) {
        admIco.src = (mapBoss && mapBoss.img) ? mapBoss.img : 'assets/ui/actionmenu/attack.png';
      }
      if (admSub) {
        if (mapBoss) {
          admSub.innerHTML = `<span class="af-admiral-live">● ${t('autofarm_admiral_active')}: ${mapBoss.name}</span>`;
        } else {
          admSub.textContent = t('autofarm_admiral_desc');
        }
      }

      // 2. Gülle seçimi ve canlı stok
      [1, 2, 3].forEach((ammoId) => {
        const qty = (st.ammo && st.ammo[ammoId]) || 0;
        const qtyEl = document.getElementById('af-ammo-qty-' + ammoId);
        if (qtyEl) qtyEl.textContent = fmt(qty);
        const card = document.querySelector(`.af-ammo-opt[data-ammo="${ammoId}"]`);
        if (card) {
          card.classList.toggle('empty', qty <= 0);
          card.classList.toggle('selected', afDraft.ammoId === ammoId);
          card.onclick = () => { afDraft.ammoId = ammoId; renderAutoFarmModal(); };
        }
      });

      // Barut & Zırh
      const barutQty = (st.items && st.items.barut) || 0;
      const zirhQty = (st.items && st.items.zirh) || 0;
      const barutBtn = document.getElementById('af-buff-barut');
      const zirhBtn = document.getElementById('af-buff-zirh');
      const barutLbl = document.getElementById('af-barut-lbl');
      const zirhLbl = document.getElementById('af-zirh-lbl');
      if (barutLbl) barutLbl.textContent = `${t('reward_gunpowder')} (${fmt(barutQty)})`;
      if (zirhLbl) zirhLbl.textContent = `${t('reward_armor')} (${fmt(zirhQty)})`;
      if (barutBtn) {
        if (barutQty <= 0) afDraft.useBarut = false;
        barutBtn.classList.toggle('selected', !!afDraft.useBarut && barutQty > 0);
        barutBtn.style.opacity = barutQty > 0 ? '1' : '0.45';
        barutBtn.onclick = () => { if (barutQty > 0) { afDraft.useBarut = !afDraft.useBarut; renderAutoFarmModal(); } };
      }
      if (zirhBtn) {
        if (zirhQty <= 0) afDraft.useZirh = false;
        zirhBtn.classList.toggle('selected', !!afDraft.useZirh && zirhQty > 0);
        zirhBtn.style.opacity = zirhQty > 0 ? '1' : '0.45';
        zirhBtn.onclick = () => { if (zirhQty > 0) { afDraft.useZirh = !afDraft.useZirh; renderAutoFarmModal(); } };
      }

      // 3. Oto Can Basma (Tamir) Eşiği
      document.querySelectorAll('#af-hp-row .af-hp-chip').forEach((chip) => {
        const val = parseInt(chip.dataset.hp, 10);
        chip.classList.toggle('selected', afDraft.repairBelowPct === val);
        chip.onclick = () => { afDraft.repairBelowPct = val; renderAutoFarmModal(); };
      });

      const startBtn = document.getElementById('btn-autofarm-start');
      if (startBtn) {
        startBtn.disabled = st.remainingSec <= 0;
      }
    }

    async function startAutoFarmFromModal() {
      const st = afStatusCache || await fetchAutoFarmStatus();
      if (!st.hasCannons) {
        document.getElementById('autofarm-modal').style.display = 'none';
        document.getElementById('nocannon-modal').style.display = 'flex';
        return;
      }
      if ((st.remainingSec || 0) <= 0) {
        toast(t('autofarm_err_time_up'));
        return;
      }
      const chosenAmmoQty = (st.ammo && st.ammo[afDraft.ammoId]) || 0;
      if (chosenAmmoQty <= 0) {
        toast(t('autofarm_err_no_ammo'));
        return;
      }
      if (Object.keys(mapNpcs).length === 0) {
        toast(t('search_failed'));
        return;
      }

      afDraft.mapLevel = currentMapLevel;
      saveAutoFarmCfg(afDraft);
      sessionStorage.setItem(AF_ACTIVE_KEY, '1');
      sessionStorage.setItem(AF_KILLS_KEY, '0');
      sessionStorage.setItem(AF_REM_KEY, String(st.remainingSec));
      afRemainingSec = st.remainingSec;

      document.getElementById('autofarm-modal').style.display = 'none';
      runAutoFarmCycle();
    }

    function maybeResumeAutoFarm() {
      if (!isAutoFarmActive()) {
        updateAutoFarmUI();
        return;
      }
      const cfg = loadAutoFarmCfg();
      if (cfg.mapLevel && cfg.mapLevel !== currentMapLevel) {
        stopAutoFarm(null, true);
        return;
      }
      runAutoFarmCycle();
    }

    async function runAutoFarmCycle() {
      if (!isAutoFarmActive()) return;
      if (document.visibilityState === 'hidden') {
        afLoopTimer = setTimeout(runAutoFarmCycle, 1000);
        return;
      }

      const cfg = loadAutoFarmCfg();
      if (cfg.targetKey !== 'all' && !mapNpcs[cfg.targetKey]) {
        stopAutoFarm(t('search_failed'));
        return;
      }

      updateAutoFarmUI(t('autofarm_checking'));
      let st;
      try {
        const results = await Promise.all([fetchAutoFarmStatus(), fetchMapNpcs()]);
        st = results[0];
      } catch (_) {
        stopAutoFarm(t('autofarm_load_err'));
        return;
      }
      if (!isAutoFarmActive()) return;

      if (!st.hasCannons) {
        stopAutoFarm(null, true);
        document.getElementById('nocannon-modal').style.display = 'flex';
        return;
      }
      if ((st.remainingSec || 0) <= 0) {
        stopAutoFarm(t('autofarm_err_time_up'));
        return;
      }
      if (((st.ammo && st.ammo[cfg.ammoId]) || 0) <= 0) {
        stopAutoFarm(t('autofarm_err_no_ammo'));
        return;
      }

      startAutoFarmTimers();

      // 1. Can kontrolü — eşik altındaysa gerçek tamir sistemiyle %100'e kadar tamir et
      const maxHp = Math.max(1, player.max_hp || st.maxHp || 10000);
      const curHp = player.hp != null ? player.hp : (st.hp || maxHp);
      const hpPct = (curHp / maxHp) * 100;

      if (cfg.repairBelowPct > 0 && curHp < maxHp && hpPct <= cfg.repairBelowPct) {
        await waitAutoFarmRepair();
        if (!isAutoFarmActive()) return;
      }

      // 2. Hedef seçimi — Amiral önceliği açıksa ve bu haritada Amiral varsa doğrudan Amirale saldır!
      let selectedNpc = null;
      let npcImg = '';
      let isTargetAdmiral = false;

      if (cfg.prioritizeAdmiral && mapBoss) {
        selectedNpc = mapBoss;
        npcImg = mapBoss.img;
        isTargetAdmiral = true;
      } else {
        const keys = Object.keys(mapNpcs);
        if (keys.length === 0) {
          stopAutoFarm(t('search_failed'));
          return;
        }
        let chosenKey = cfg.targetKey;
        if (chosenKey === 'all' || !mapNpcs[chosenKey]) {
          const roll = Math.random() * 100;
          chosenKey = roll < 45 ? keys[0] : (roll < 80 ? (keys[1] || keys[0]) : (keys[2] || keys[1] || keys[0]));
        }
        selectedNpc = mapNpcs[chosenKey];
        npcImg = `assets/ships/npcc/map${currentMapLevel}/${chosenKey}.swf/images/7.png`;
      }

      if (!selectedNpc) {
        stopAutoFarm(t('search_failed'));
        return;
      }

      updateAutoFarmUI(
        isTargetAdmiral
          ? `⚓ ${t('autofarm_admiral_found')} ${selectedNpc.name}...`
          : `${t('autofarm_searching')} ${selectedNpc.name}...`
      );

      // Kısa doğal arama beklemesi (1.8sn, iptal edilebilir)
      await new Promise(resolve => {
        afLoopTimer = setTimeout(resolve, 1800);
      });
      if (!isAutoFarmActive()) return;

      // Seçili gülle & güçlendiricileri savaş ekranına aktar
      localStorage.setItem('sp_selected_ammo', String(cfg.ammoId));
      const useB = !!(cfg.useBarut && st.items && st.items.barut > 0);
      const useZ = !!(cfg.useZirh && st.items && st.items.zirh > 0);
      localStorage.setItem('sp_use_barut', useB ? 'true' : 'false');
      localStorage.setItem('sp_use_zirh', useZ ? 'true' : 'false');

      // Özel savaş bayraklarını temizle (normal NPC veya Amiral harita savaşı)
      ['sp_combat_is_tower','sp_combat_tower_id','sp_combat_is_weekly_boss','sp_combat_is_tiamat','sp_combat_is_pvp'].forEach(k => localStorage.removeItem(k));

      localStorage.setItem('sp_current_map', String(currentMapLevel));
      localStorage.setItem('sp_current_target_name', selectedNpc.name);
      localStorage.setItem('sp_current_target_img', npcImg);
      localStorage.setItem('sp_current_target_hp', String(selectedNpc.hp));
      localStorage.setItem('sp_current_target_maxHp', String(selectedNpc.hp));
      localStorage.setItem('sp_current_target_dmg', String(selectedNpc.damage));
      localStorage.setItem('sp_current_target_gold', String(selectedNpc.gold || 0));
      localStorage.setItem('sp_current_target_pearl', String(selectedNpc.pearl || 0));
      localStorage.setItem('sp_current_target_xp', String(selectedNpc.xp || 0));
      localStorage.setItem('sp_current_target_tier', String(isTargetAdmiral ? 3 : (selectedNpc.tier || 1)));

      // Haritada geçen süreyi kaydet
      const spent = Math.max(1, Math.round((Date.now() - afHeartbeatAnchor) / 1000));
      if (spent >= 2) {
        afHeartbeatAnchor = Date.now();
        await sendAutoFarmHeartbeat(spent);
        if (!isAutoFarmActive()) return;
      }

      clearAutoFarmTimers();
      const randId = Math.floor(Math.random() * 9000) + 1;
      goTo(`fight.html?npcId=${randId}&map=${currentMapLevel}&submap=${currentMapSub}`);
    }

    function waitAutoFarmRepair() {
      return new Promise(resolve => {
        const tick = async () => {
          if (!isAutoFarmActive()) { resolve(); return; }
          const maxHp = Math.max(1, player.max_hp || 10000);
          const pct = Math.min(100, Math.round(((player.hp || 0) / maxHp) * 100));
          updateAutoFarmUI(`${t('autofarm_repairing')} (%${pct})`);

          if ((player.hp || 0) >= maxHp) {
            if (isRepairing) stopRepair(true);
            afLoopTimer = setTimeout(resolve, 450);
            return;
          }
          if (!isRepairing && repairCooldownEnd <= Date.now()) {
            startRepair();
          }
          afLoopTimer = setTimeout(tick, 600);
        };
        tick();
      });
    }

    // Buton ve modal dinleyicileri
    const btnAutoFarm = document.getElementById('btn-autofarm');
    if (btnAutoFarm) {
      btnAutoFarm.addEventListener('click', () => {
        if (isAutoFarmActive()) {
          stopAutoFarm(null, true);
        } else {
          if (uiLocked) return;
          openAutoFarmModal();
        }
      });
    }
    const afStopBtn = document.getElementById('af-stop-btn');
    if (afStopBtn) afStopBtn.addEventListener('click', () => stopAutoFarm(null, true));

    const btnCloseAfModal = document.getElementById('btn-close-autofarm-modal');
    if (btnCloseAfModal) btnCloseAfModal.addEventListener('click', () => {
      const m = document.getElementById('autofarm-modal');
      if (m) m.style.display = 'none';
    });
    const afModalEl = document.getElementById('autofarm-modal');
    if (afModalEl) afModalEl.addEventListener('click', (e) => {
      if (e.target === afModalEl) afModalEl.style.display = 'none';
    });
    const btnAfStart = document.getElementById('btn-autofarm-start');
    if (btnAfStart) btnAfStart.addEventListener('click', startAutoFarmFromModal);

    // Oyuncu başka sayfaya veya harita değişimine tıklarsa oto farmı temiz durdur
    document.querySelectorAll('.stack-btn, .action-card, .nav-arrow-btn').forEach(el => {
      el.addEventListener('click', () => {
        if (isAutoFarmActive()) stopAutoFarm(null, true);
      });
    });

    loadData();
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
      layer.style.cssText = 'position:absolute; inset:0; z-index:2; pointer-events:none; overflow:hidden;';
      const page = document.querySelector('.page') || document.body;
      page.appendChild(layer);

      function spawn() {
        if (localStorage.getItem('sp_setting_graphics') === 'false') return;
        if (Math.random() > 0.75) return;
        const c = cfg[Math.floor(Math.random() * cfg.length)];
        const img = document.createElement('img');
        img.style.position = 'absolute';
        img.style.width = c.t === 'bird' ? '30px' : '70px';
        img.style.height = c.t === 'bird' ? '30px' : '70px';
        img.style.objectFit = 'contain';
        img.style.opacity = '0';
        img.style.filter = 'drop-shadow(0 8px 8px rgba(0,0,0,0.5))';

        let flyRight = Math.random() > 0.5;
        let startX = c.t === 'bird' ? (flyRight ? -50 : 450) : (Math.random() * 350 - 20);
        let startY = c.t === 'bird' ? (Math.random() * 500 + 100) : (Math.random() * 150 + 350);

        let moveX = c.t === 'bird' ? (flyRight ? 520 : -520) : 0;
        let moveY = c.t === 'bird' ? ((Math.random() - 0.5) * 160) : 0;

        let duration = c.t === 'bird' ? 8000 : 1600;

        img.style.transition = `opacity 0.6s, transform ${duration}ms linear`;
        img.style.left = startX + 'px';
        img.style.top = startY + 'px';

        let scale = moveX < 0 ? 'scaleX(-1)' : 'scaleX(1)';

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
          img.style.opacity = c.t === 'fish' ? '0.95' : '0.90';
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

      setInterval(spawn, 2000);
      setTimeout(spawn, 500);
    })();
