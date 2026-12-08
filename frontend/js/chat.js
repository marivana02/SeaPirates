/* ══════════════════════════════════════════════════════════════
   SeaPirates — Gelişmiş Seafight Tarzı Canlı Sohbet (chat.js v2)
   - Harita (map.html) ve Savaş (fight.html, fight-pvp.html) ekranlarında
     altta kompakt korsan çubuğu olarak durur; tıklayınca açılır.
   - #ID + Nick (taçsız temiz görünüm), tıklamalı Fısıltı (Whisper) çipi,
     hızlı korsan ifadeleri, boyut büyütme/küçültme, mobil klavye uyumu.
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var path = (window.location.pathname || '').toLowerCase();
  var isMapPage = /\/map\.html$/.test(path);
  var isFightPage = /\/fight(-pvp)?\.html$/.test(path);
  if (!isMapPage && !isFightPage) return;

  var token = localStorage.getItem('sp_token');
  if (!token) return;

  var ORIGIN = window.__API_URL__ || window.location.origin;
  var socket = null;
  var isOpen = false;
  var isTall = false;
  var showQuickBar = false;
  var activeChannel = localStorage.getItem('sp_chat_channel') || 'global';
  if (['global', 'tr', 'en'].indexOf(activeChannel) === -1) activeChannel = 'global';

  var unreadCount = 0;
  var onlineCount = 1;
  var myPlayerId = 0;
  var whisperTarget = null; // { id, nick }
  var isAtBottom = true;
  var messagesByChannel = { global: [], tr: [], en: [] };

  try {
    var me = JSON.parse(localStorage.getItem('sp_player') || '{}');
    myPlayerId = parseInt(me.id, 10) || 0;
  } catch (_) {}

  var lang = (localStorage.getItem('sp_lang') || 'tr').toLowerCase();
  var isTr = lang === 'tr';

  var L = {
    openHint: isTr ? 'Sohbeti açmak için dokun...' : 'Tap to open chat...',
    placeholder: isTr ? 'Mesaj yaz...' : 'Type a message...',
    whisperPh: isTr ? 'Özel mesaj yaz...' : 'Type private whisper...',
    empty: isTr ? 'Henüz mesaj yok — ilk selamı sen ver! ⚓' : 'No messages yet — say ahoy! ⚓',
    whisperTag: isTr ? 'Fısıltı' : 'Whisper',
    rateLimit: isTr ? 'Çok hızlı gönderiyorsun...' : 'Slow down a moment...',
    newMsg: isTr ? '↓ Yeni mesaj' : '↓ New message',
    online: isTr ? 'çevrimiçi' : 'online',
    quickPhrases: isTr
      ? ['⚓ Selam kaptanlar!', '🏴‍☠️ Amiral çıktı!', '🔥 Tiamat!', '⚔️ PvP var mı?', '👍', '😂', '☠️']
      : ['⚓ Ahoy captains!', '🏴‍☠️ Admiral spawned!', '🔥 Tiamat!', '⚔️ PvP?', '👍', '😂', '☠️']
  };

  function injectStyles() {
    if (document.getElementById('sp-chat-styles')) return;
    var style = document.createElement('style');
    style.id = 'sp-chat-styles';
    style.textContent = [
      '#sp-chat-root {',
      '  position: fixed; left: 50%; transform: translateX(-50%);',
      '  width: calc(100% - 14px); max-width: 416px;',
      '  z-index: 960; font-family: "Inter", sans-serif; pointer-events: none;',
      '  transition: bottom 0.18s ease-out;',
      '}',
      '#sp-chat-root * { box-sizing: border-box; }',

      '/* Kapalı Dock Bar */',
      '.sp-chat-dock {',
      '  pointer-events: auto; display: flex; align-items: center; gap: 8px;',
      '  height: 36px; padding: 0 12px; border-radius: 11px;',
      '  background: linear-gradient(180deg, rgba(38, 24, 12, 0.94) 0%, rgba(16, 10, 5, 0.97) 100%);',
      '  border: 1.5px solid rgba(212, 163, 49, 0.72);',
      '  box-shadow: 0 5px 16px rgba(0, 0, 0, 0.75), inset 0 1px 0 rgba(215, 242, 255, 0.25);',
      '  cursor: pointer; user-select: none; -webkit-tap-highlight-color: transparent;',
      '  transition: transform 0.1s, border-color 0.2s;',
      '}',
      '.sp-chat-dock:active { transform: scale(0.985); }',
      '.sp-chat-dot {',
      '  width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;',
      '  background: #2ecc71; box-shadow: 0 0 8px #2ecc71;',
      '}',
      '.sp-chat-dot.offline { background: #f39c12; box-shadow: 0 0 6px #f39c12; }',
      '.sp-chat-dock-title {',
      '  font-family: "Cinzel", serif; font-weight: 900; font-size: 0.73rem;',
      '  color: #f4c84c; letter-spacing: 0.06em; flex-shrink: 0;',
      '  display: inline-flex; align-items: center; gap: 5px;',
      '}',
      '.sp-chat-dock-sep { color: rgba(200, 150, 42, 0.45); font-size: 0.75rem; }',
      '.sp-chat-dock-preview {',
      '  flex: 1; min-width: 0; font-size: 0.72rem; color: #e2cfa9;',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
      '}',
      '.sp-chat-unread {',
      '  display: none; min-width: 19px; height: 19px; padding: 0 6px;',
      '  border-radius: 999px; background: linear-gradient(180deg, #ff5e57, #c0392b); color: #fff;',
      '  font-size: 0.64rem; font-weight: 900; align-items: center; justify-content: center;',
      '  box-shadow: 0 0 10px rgba(231, 76, 60, 0.75); flex-shrink: 0;',
      '}',
      '.sp-chat-unread.show { display: inline-flex; }',
      '.sp-chat-dock-arrow { font-size: 0.7rem; color: #d4a331; flex-shrink: 0; }',

      '/* Açık Seafight Sohbet Penceresi */',
      '.sp-chat-panel {',
      '  pointer-events: auto; display: none; flex-direction: column;',
      '  height: 270px; border-radius: 13px; overflow: hidden; position: relative;',
      '  background: linear-gradient(180deg, rgba(22, 14, 8, 0.94) 0%, rgba(11, 7, 4, 0.96) 100%);',
      '  border: 2px solid #a8761c;',
      '  box-shadow: 0 -6px 30px rgba(0, 0, 0, 0.88), inset 0 0 0 1px rgba(255, 224, 150, 0.14), inset 0 1px 0 rgba(215, 242, 255, 0.3);',
      '  backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);',
      '  transition: height 0.2s ease;',
      '}',
      '#sp-chat-root.tall .sp-chat-panel { height: 390px; }',
      '#sp-chat-root.open .sp-chat-dock { display: none; }',
      '#sp-chat-root.open .sp-chat-panel { display: flex; }',

      '.sp-chat-header {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 6px;',
      '  padding: 6px 8px;',
      '  background: linear-gradient(180deg, rgba(58, 35, 15, 0.96), rgba(30, 18, 7, 0.98));',
      '  border-bottom: 1.5px solid rgba(212, 163, 49, 0.45);',
      '}',
      '.sp-chat-tabs { display: flex; gap: 4px; align-items: center; }',
      '.sp-chat-tab {',
      '  background: rgba(0, 0, 0, 0.38); border: 1px solid rgba(200, 150, 42, 0.28);',
      '  color: #bda07a; font-family: "Cinzel", serif; font-size: 0.67rem; font-weight: 800;',
      '  padding: 4px 9px; border-radius: 7px; cursor: pointer; transition: all 0.15s;',
      '}',
      '.sp-chat-tab.active {',
      '  background: linear-gradient(180deg, #d8a735, #8e6114);',
      '  border-color: #fde68a; color: #1b0f04;',
      '  box-shadow: 0 2px 8px rgba(216, 167, 53, 0.35);',
      '}',
      '.sp-chat-head-right { display: flex; align-items: center; gap: 6px; }',
      '.sp-chat-online {',
      '  font-size: 0.66rem; font-weight: 800; color: #6be59d;',
      '  background: rgba(46, 204, 113, 0.12); border: 1px solid rgba(88, 214, 141, 0.28);',
      '  padding: 2px 7px; border-radius: 999px; display: inline-flex; align-items: center; gap: 4px;',
      '}',
      '.sp-chat-icon-btn {',
      '  width: 25px; height: 25px; border-radius: 7px;',
      '  background: rgba(255, 255, 255, 0.07); border: 1px solid rgba(200, 150, 42, 0.35);',
      '  color: #f5e6c8; font-size: 0.74rem; font-weight: 900; cursor: pointer;',
      '  display: flex; align-items: center; justify-content: center;',
      '}',
      '.sp-chat-icon-btn.close {',
      '  background: rgba(192, 57, 43, 0.38); border-color: rgba(231, 76, 60, 0.6); color: #ffd7d2;',
      '}',

      '.sp-chat-notice {',
      '  display: none; padding: 3px 10px; font-size: 0.66rem; font-weight: 700;',
      '  color: #ffd580; background: rgba(192, 57, 43, 0.26); text-align: center;',
      '  border-bottom: 1px solid rgba(231, 76, 60, 0.3);',
      '}',
      '.sp-chat-notice.show { display: block; }',

      '.sp-chat-feed-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }',
      '.sp-chat-feed {',
      '  flex: 1; min-height: 0; overflow-y: auto; padding: 7px 9px;',
      '  display: flex; flex-direction: column; gap: 5px;',
      '  scrollbar-width: thin; scrollbar-color: #7a4a18 rgba(0, 0, 0, 0.25);',
      '}',
      '.sp-chat-empty {',
      '  text-align: center; color: #9c7f5d; font-size: 0.74rem; margin: auto 0; font-style: italic;',
      '}',
      '.sp-chat-row {',
      '  font-size: 0.76rem; line-height: 1.4; color: #f6ead4;',
      '  word-break: break-word; padding: 4px 7px; border-radius: 7px;',
      '  background: rgba(255, 255, 255, 0.03);',
      '  border-left: 2px solid rgba(200, 150, 42, 0.22);',
      '}',
      '.sp-chat-row.mine {',
      '  background: rgba(46, 204, 113, 0.09); border-left-color: rgba(88, 214, 141, 0.65);',
      '}',
      '.sp-chat-row.whisper {',
      '  background: rgba(142, 68, 173, 0.2); border-left: 2.5px solid #c39bd3; color: #f1e0fa;',
      '}',
      '.sp-chat-time { font-size: 0.61rem; color: #8c7253; margin-right: 5px; font-variant-numeric: tabular-nums; }',
      '.sp-chat-id {',
      '  display: inline-block; font-size: 0.63rem; font-weight: 800;',
      '  color: #e2b84c; background: rgba(200, 150, 42, 0.16);',
      '  border: 1px solid rgba(200, 150, 42, 0.32); border-radius: 4px;',
      '  padding: 0 5px; margin-right: 5px; cursor: pointer; vertical-align: baseline;',
      '}',
      '.sp-chat-nick {',
      '  font-weight: 800; color: #f8d474; margin-right: 5px; cursor: pointer;',
      '}',
      '.sp-chat-nick.me { color: #6be59d; }',
      '.sp-chat-nick.admin { color: #ff857a; }',
      '.sp-chat-msg { color: #f5ebd6; }',

      '.sp-chat-jump {',
      '  display: none; position: absolute; right: 10px; bottom: 8px; z-index: 5;',
      '  background: linear-gradient(180deg, #d4a331, #8a5e14); color: #1c1005;',
      '  border: 1px solid #fde68a; border-radius: 999px;',
      '  font-size: 0.64rem; font-weight: 900; padding: 3px 10px; cursor: pointer;',
      '  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.65);',
      '}',
      '.sp-chat-jump.show { display: inline-flex; }',

      '/* Aktif Fısıltı Hedefi Çipi */',
      '.sp-chat-whisper-bar {',
      '  display: none; align-items: center; justify-content: space-between; gap: 6px;',
      '  padding: 4px 9px; background: rgba(142, 68, 173, 0.24);',
      '  border-top: 1px solid rgba(195, 155, 211, 0.35);',
      '  font-size: 0.68rem; font-weight: 700; color: #ebd6f7;',
      '}',
      '.sp-chat-whisper-bar.show { display: flex; }',
      '.sp-chat-whisper-cancel {',
      '  background: rgba(255, 255, 255, 0.14); border: none; color: #fff;',
      '  width: 18px; height: 18px; border-radius: 50%; font-size: 0.64rem; cursor: pointer;',
      '}',

      '/* Hızlı Korsan Mesajları Çubuğu */',
      '.sp-chat-quick {',
      '  display: none; gap: 5px; padding: 5px 8px; overflow-x: auto;',
      '  background: rgba(18, 11, 5, 0.92); border-top: 1px solid rgba(200, 150, 42, 0.22);',
      '  scrollbar-width: none;',
      '}',
      '.sp-chat-quick::-webkit-scrollbar { display: none; }',
      '.sp-chat-quick.show { display: flex; }',
      '.sp-chat-qchip {',
      '  white-space: nowrap; flex-shrink: 0; padding: 4px 8px; border-radius: 999px;',
      '  background: rgba(200, 150, 42, 0.14); border: 1px solid rgba(200, 150, 42, 0.35);',
      '  color: #f5e6c8; font-size: 0.66rem; font-weight: 700; cursor: pointer;',
      '}',
      '.sp-chat-qchip:active { transform: scale(0.95); }',

      '/* Alt Yazma Satırı */',
      '.sp-chat-input-row {',
      '  display: flex; align-items: center; gap: 6px; padding: 6px 8px;',
      '  background: rgba(9, 5, 2, 0.92);',
      '  border-top: 1px solid rgba(200, 150, 42, 0.35);',
      '}',
      '.sp-chat-quick-toggle {',
      '  width: 32px; height: 34px; border-radius: 8px; flex-shrink: 0;',
      '  background: rgba(200, 150, 42, 0.15); border: 1px solid rgba(200, 150, 42, 0.38);',
      '  color: #f0c040; font-size: 0.85rem; cursor: pointer;',
      '  display: flex; align-items: center; justify-content: center;',
      '}',
      '.sp-chat-quick-toggle.active { background: rgba(240, 192, 64, 0.3); border-color: #fde68a; }',
      '.sp-chat-input {',
      '  flex: 1; min-width: 0; height: 34px; padding: 0 11px;',
      '  border-radius: 8px; border: 1.5px solid rgba(200, 150, 42, 0.45);',
      '  background: rgba(28, 17, 8, 0.95); color: #fff6e5;',
      '  font-size: 0.78rem; outline: none;',
      '}',
      '.sp-chat-input:focus { border-color: #f0c040; box-shadow: 0 0 8px rgba(240, 192, 64, 0.25); }',
      '.sp-chat-send {',
      '  height: 34px; padding: 0 14px; border-radius: 8px;',
      '  background: linear-gradient(180deg, #dfb03d, #8c5f14);',
      '  border: 1.5px solid #fde68a; color: #1b0f04;',
      '  font-family: "Cinzel", serif; font-weight: 900; font-size: 0.82rem;',
      '  cursor: pointer; flex-shrink: 0;',
      '}',
      '.sp-chat-send:active { transform: scale(0.95); }'
    ].join('\n');
    document.head.appendChild(style);
  }

  function formatTime(iso) {
    try {
      var d = iso ? new Date(iso) : new Date();
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (_) {
      return '--:--';
    }
  }

  function updateBottomPosition() {
    var root = document.getElementById('sp-chat-root');
    if (!root) return;
    // Mobil klavye açıkken chat girişini klavyenin hemen üstünde tut
    var kbLift = 0;
    if (isOpen && window.visualViewport) {
      var diff = window.innerHeight - window.visualViewport.height - (window.visualViewport.offsetTop || 0);
      if (diff > 90) kbLift = diff;
    }
    if (kbLift > 0) {
      root.style.bottom = (kbLift + 6) + 'px';
      return;
    }
    if (isFightPage) {
      var bar = document.getElementById('ammo-bar');
      var barH = bar ? (bar.offsetHeight || 54) : 54;
      root.style.bottom = (barH + 8) + 'px';
    } else if (isMapPage) {
      var dash = document.querySelector('.dashboard-panel');
      var dashH = dash ? (dash.offsetHeight || 152) : 152;
      root.style.bottom = (dashH + 6) + 'px';
    } else {
      root.style.bottom = '10px';
    }
  }

  function buildUI() {
    if (document.getElementById('sp-chat-root')) return;
    injectStyles();

    var root = document.createElement('div');
    root.id = 'sp-chat-root';
    root.innerHTML =
      '<div class="sp-chat-dock" id="sp-chat-dock">' +
        '<span class="sp-chat-dot offline" id="sp-chat-dock-dot"></span>' +
        '<span class="sp-chat-dock-title">💬 CHAT</span>' +
        '<span class="sp-chat-dock-sep">|</span>' +
        '<span class="sp-chat-dock-preview" id="sp-chat-preview">' + L.openHint + '</span>' +
        '<span class="sp-chat-unread" id="sp-chat-unread">0</span>' +
        '<span class="sp-chat-dock-arrow">▲</span>' +
      '</div>' +
      '<div class="sp-chat-panel" id="sp-chat-panel">' +
        '<div class="sp-chat-header">' +
          '<div class="sp-chat-tabs">' +
            '<button type="button" class="sp-chat-tab" data-ch="global">🌍 Global</button>' +
            '<button type="button" class="sp-chat-tab" data-ch="tr">🇹🇷 TR</button>' +
            '<button type="button" class="sp-chat-tab" data-ch="en">🇬🇧 EN</button>' +
          '</div>' +
          '<div class="sp-chat-head-right">' +
            '<span class="sp-chat-online"><span class="sp-chat-dot" id="sp-chat-head-dot"></span><span id="sp-chat-online-cnt">1</span></span>' +
            '<button type="button" class="sp-chat-icon-btn" id="sp-chat-resize" title="Boyut">⤢</button>' +
            '<button type="button" class="sp-chat-icon-btn close" id="sp-chat-close" title="Kapat">▼</button>' +
          '</div>' +
        '</div>' +
        '<div class="sp-chat-notice" id="sp-chat-notice"></div>' +
        '<div class="sp-chat-feed-wrap">' +
          '<div class="sp-chat-feed" id="sp-chat-feed"><div class="sp-chat-empty">...</div></div>' +
          '<button type="button" class="sp-chat-jump" id="sp-chat-jump">' + L.newMsg + '</button>' +
        '</div>' +
        '<div class="sp-chat-whisper-bar" id="sp-chat-whisper-bar">' +
          '<span id="sp-chat-whisper-lbl"></span>' +
          '<button type="button" class="sp-chat-whisper-cancel" id="sp-chat-whisper-cancel">✕</button>' +
        '</div>' +
        '<div class="sp-chat-quick" id="sp-chat-quick"></div>' +
        '<div class="sp-chat-input-row">' +
          '<button type="button" class="sp-chat-quick-toggle" id="sp-chat-quick-toggle" title="Hızlı Mesaj">⚓</button>' +
          '<input type="text" class="sp-chat-input" id="sp-chat-input" maxlength="220" autocomplete="off" placeholder="' + L.placeholder + '" />' +
          '<button type="button" class="sp-chat-send" id="sp-chat-send">➤</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);

    // Hızlı korsan ifadeleri
    var quickBox = document.getElementById('sp-chat-quick');
    L.quickPhrases.forEach(function (phrase) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sp-chat-qchip';
      chip.textContent = phrase;
      chip.addEventListener('click', function () {
        var inp = document.getElementById('sp-chat-input');
        if (!inp) return;
        inp.value = phrase;
        sendCurrentMessage();
      });
      quickBox.appendChild(chip);
    });

    updateBottomPosition();
    window.addEventListener('resize', updateBottomPosition);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateBottomPosition);
      window.visualViewport.addEventListener('scroll', updateBottomPosition);
    }
    setTimeout(updateBottomPosition, 450);

    document.getElementById('sp-chat-dock').addEventListener('click', function () { setOpen(true); });
    document.getElementById('sp-chat-close').addEventListener('click', function () { setOpen(false); });
    document.getElementById('sp-chat-resize').addEventListener('click', function () {
      isTall = !isTall;
      root.classList.toggle('tall', isTall);
      setTimeout(scrollFeedBottom, 210);
    });
    document.getElementById('sp-chat-quick-toggle').addEventListener('click', function () {
      showQuickBar = !showQuickBar;
      document.getElementById('sp-chat-quick').classList.toggle('show', showQuickBar);
      this.classList.toggle('active', showQuickBar);
    });
    document.getElementById('sp-chat-whisper-cancel').addEventListener('click', function () {
      setWhisperTarget(null);
    });

    var feed = document.getElementById('sp-chat-feed');
    var jumpBtn = document.getElementById('sp-chat-jump');
    feed.addEventListener('scroll', function () {
      isAtBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 28;
      if (isAtBottom) jumpBtn.classList.remove('show');
    });
    jumpBtn.addEventListener('click', function () {
      scrollFeedBottom();
      jumpBtn.classList.remove('show');
    });

    root.querySelectorAll('.sp-chat-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        switchChannel(tab.dataset.ch);
      });
    });

    var sendBtn = document.getElementById('sp-chat-send');
    var input = document.getElementById('sp-chat-input');
    sendBtn.addEventListener('click', sendCurrentMessage);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendCurrentMessage();
      }
    });

    updateTabHighlight();
    loadHistoryREST(activeChannel);
  }

  function showNotice(txt) {
    var el = document.getElementById('sp-chat-notice');
    if (!el) return;
    el.textContent = txt;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function setWhisperTarget(target) {
    whisperTarget = target;
    var bar = document.getElementById('sp-chat-whisper-bar');
    var lbl = document.getElementById('sp-chat-whisper-lbl');
    var inp = document.getElementById('sp-chat-input');
    if (!bar || !lbl || !inp) return;
    if (whisperTarget && whisperTarget.id) {
      lbl.textContent = '🔒 ' + L.whisperTag + ' → #' + whisperTarget.id + ' ' + (whisperTarget.nick || '');
      bar.classList.add('show');
      inp.placeholder = L.whisperPh;
      inp.focus();
    } else {
      bar.classList.remove('show');
      inp.placeholder = L.placeholder;
    }
  }

  function setOpen(open) {
    isOpen = !!open;
    var root = document.getElementById('sp-chat-root');
    if (root) root.classList.toggle('open', isOpen);
    updateBottomPosition();
    if (isOpen) {
      unreadCount = 0;
      updateUnreadBadge();
      isAtBottom = true;
      scrollFeedBottom();
    } else {
      if (typeof window.dismissKeyboard === 'function') window.dismissKeyboard(false);
    }
  }

  function setConnectionDot(connected) {
    ['sp-chat-dock-dot', 'sp-chat-head-dot'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.toggle('offline', !connected);
    });
  }

  function updateTabHighlight() {
    document.querySelectorAll('#sp-chat-root .sp-chat-tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.ch === activeChannel);
    });
  }

  function updateUnreadBadge() {
    var el = document.getElementById('sp-chat-unread');
    if (!el) return;
    if (unreadCount > 0 && !isOpen) {
      el.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
      el.classList.add('show');
    } else {
      el.classList.remove('show');
    }
  }

  function updatePreview(msg) {
    var el = document.getElementById('sp-chat-preview');
    if (!el) return;
    if (!msg) {
      el.textContent = activeChannel.toUpperCase() + ' · ' + L.openHint;
      return;
    }
    var prefix = msg.isWhisper ? '[' + L.whisperTag + '] ' : '';
    el.textContent = prefix + '#' + msg.playerId + ' ' + msg.username + ': ' + msg.message;
  }

  function scrollFeedBottom() {
    var feed = document.getElementById('sp-chat-feed');
    if (feed) {
      feed.scrollTop = feed.scrollHeight;
      isAtBottom = true;
    }
  }

  function createMessageRow(msg) {
    var isMine = !!(myPlayerId && msg.playerId === myPlayerId);
    var row = document.createElement('div');
    row.className = 'sp-chat-row' + (msg.isWhisper ? ' whisper' : (isMine ? ' mine' : ''));

    var timeSpan = document.createElement('span');
    timeSpan.className = 'sp-chat-time';
    timeSpan.textContent = formatTime(msg.createdAt);
    row.appendChild(timeSpan);

    var idSpan = document.createElement('span');
    idSpan.className = 'sp-chat-id';
    idSpan.textContent = '#' + (msg.playerId || '?');
    var onPickUser = function () {
      if (msg.playerId && msg.playerId !== myPlayerId) {
        setWhisperTarget({ id: msg.playerId, nick: msg.username });
      }
    };
    idSpan.addEventListener('click', onPickUser);
    row.appendChild(idSpan);

    var nickSpan = document.createElement('span');
    var nickCls = 'sp-chat-nick';
    if (msg.isAdmin) nickCls += ' admin';
    else if (isMine) nickCls += ' me';
    nickSpan.className = nickCls;
    // Kullanici adinin solunda tac yok — temiz Seafight gorunumu
    if (msg.isWhisper) {
      nickSpan.textContent = msg.username + ' → #' + msg.targetId + ' ' + (msg.targetName || '') + ':';
    } else {
      nickSpan.textContent = msg.username + ':';
    }
    nickSpan.addEventListener('click', onPickUser);
    row.appendChild(nickSpan);

    var textSpan = document.createElement('span');
    textSpan.className = 'sp-chat-msg';
    textSpan.textContent = msg.message || '';
    row.appendChild(textSpan);

    return row;
  }

  function renderFeed() {
    var feed = document.getElementById('sp-chat-feed');
    if (!feed) return;
    var list = messagesByChannel[activeChannel] || [];
    feed.innerHTML = '';
    if (list.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'sp-chat-empty';
      empty.textContent = L.empty;
      feed.appendChild(empty);
      updatePreview(null);
      return;
    }
    list.forEach(function (m) { feed.appendChild(createMessageRow(m)); });
    updatePreview(list[list.length - 1]);
    scrollFeedBottom();
  }

  function appendIncomingMessage(msg) {
    if (!msg) return;
    var ch = msg.isWhisper ? activeChannel : (msg.channel || 'global');
    if (!messagesByChannel[ch]) messagesByChannel[ch] = [];
    if (msg.id && messagesByChannel[ch].some(function (x) { return x.id === msg.id; })) return;
    messagesByChannel[ch].push(msg);
    if (messagesByChannel[ch].length > 80) messagesByChannel[ch].shift();

    if (ch === activeChannel) {
      var feed = document.getElementById('sp-chat-feed');
      if (feed) {
        var empty = feed.querySelector('.sp-chat-empty');
        if (empty) empty.remove();
        feed.appendChild(createMessageRow(msg));
        if (feed.children.length > 80) feed.removeChild(feed.firstChild);
        if (isAtBottom || msg.playerId === myPlayerId) {
          scrollFeedBottom();
        } else {
          var jumpBtn = document.getElementById('sp-chat-jump');
          if (jumpBtn) jumpBtn.classList.add('show');
        }
      }
      updatePreview(msg);
      if (!isOpen && msg.playerId !== myPlayerId) {
        unreadCount++;
        updateUnreadBadge();
      }
    }
  }

  function switchChannel(ch) {
    if (['global', 'tr', 'en'].indexOf(ch) === -1) return;
    activeChannel = ch;
    localStorage.setItem('sp_chat_channel', ch);
    updateTabHighlight();
    if (socket && socket.connected) {
      socket.emit('chat:join', ch);
    } else {
      loadHistoryREST(ch);
    }
  }

  async function loadHistoryREST(ch) {
    try {
      var res = await fetch(ORIGIN + '/api/chat/history?channel=' + encodeURIComponent(ch), {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if (!res.ok) return;
      var data = await res.json();
      messagesByChannel[ch] = data.messages || [];
      if (ch === activeChannel) renderFeed();
    } catch (_) {}
  }

  async function sendCurrentMessage() {
    var inp = document.getElementById('sp-chat-input');
    if (!inp) return;
    var raw = (inp.value || '').trim();
    if (!raw) return;
    inp.value = '';

    var finalMsg = raw;
    if (whisperTarget && whisperTarget.id && !/^\/w\s+/i.test(raw)) {
      finalMsg = '/w ' + whisperTarget.id + ' ' + raw;
    }

    if (socket && socket.connected) {
      socket.emit('chat:send', { channel: activeChannel, message: finalMsg });
      return;
    }
    try {
      var res = await fetch(ORIGIN + '/api/chat/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ channel: activeChannel, message: finalMsg })
      });
      if (res.status === 429) {
        showNotice(L.rateLimit);
      } else if (res.ok) {
        var d = await res.json();
        if (d.msg) appendIncomingMessage(d.msg);
      }
    } catch (_) {}
  }

  function connectChatSocket() {
    if (typeof window.io !== 'function' || socket) return;
    socket = window.io(ORIGIN, {
      auth: { token: token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 2500
    });

    socket.on('connect', function () {
      setConnectionDot(true);
      socket.emit('chat:join', activeChannel);
    });
    socket.on('disconnect', function () {
      setConnectionDot(false);
    });
    socket.on('chat:history', function (data) {
      if (!data) return;
      var ch = data.channel || activeChannel;
      messagesByChannel[ch] = data.messages || [];
      if (data.online) {
        onlineCount = data.online;
        var oEl = document.getElementById('sp-chat-online-cnt');
        if (oEl) oEl.textContent = String(onlineCount);
      }
      if (ch === activeChannel) renderFeed();
    });
    socket.on('chat:msg', function (msg) {
      appendIncomingMessage(msg);
    });
    socket.on('chat:error', function (err) {
      if (err && err.error === 'rate_limit') showNotice(L.rateLimit);
    });
    socket.on('chat:online', function (d) {
      if (!d || !d.count) return;
      onlineCount = d.count;
      var oEl = document.getElementById('sp-chat-online-cnt');
      if (oEl) oEl.textContent = String(onlineCount);
    });
  }

  function ensureSocketScript(cb) {
    if (typeof window.io === 'function') { cb(); return; }
    var s = document.createElement('script');
    s.src = ORIGIN + '/socket.io/socket.io.js';
    s.async = true;
    s.onload = cb;
    document.head.appendChild(s);
  }

  function init() {
    buildUI();
    ensureSocketScript(connectChatSocket);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
