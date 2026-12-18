'use strict';

(function initSeaPiratesBilling() {
  const ROOT = window.__API_URL__ || window.location.origin;
  let activeCallback = null;
  let verifyInFlight = false;

  function notifyUser(msg, isErr) {
    if (typeof window.showAlert === 'function') {
      window.showAlert(msg, isErr ? 'HATA' : 'GOOGLE PLAY', false);
    } else if (typeof window.toast2 === 'function') {
      window.toast2(msg, isErr ? 'err' : 'ok', 3200);
    } else {
      alert(msg);
    }
  }

  function isNativeBillingAvailable() {
    try {
      return !!(window.SeaPiratesBilling && typeof window.SeaPiratesBilling.isAvailable === 'function' && window.SeaPiratesBilling.isAvailable());
    } catch (_) {
      return false;
    }
  }

  async function verifyOnServer(productId, purchaseToken) {
    if (verifyInFlight) return;
    verifyInFlight = true;
    try {
      const token = localStorage.getItem('sp_token');
      if (!token) return;
      const res = await fetch(ROOT + '/api/billing/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ productId, purchaseToken })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        notifyUser(data.error || 'Satın alma doğrulanamadı.', true);
        return;
      }
      if (data.consumeToken && window.SeaPiratesBilling && typeof window.SeaPiratesBilling.consumePurchase === 'function') {
        try { window.SeaPiratesBilling.consumePurchase(data.consumeToken); } catch (_) {}
      }
      if (!data.alreadyProcessed) {
        const lbl = (data.reward && data.reward.label) ? data.reward.label : productId;
        notifyUser(`✅ ${lbl} başarıyla hesabına tanımlandı!`, false);
      }
      if (typeof activeCallback === 'function') {
        const cb = activeCallback;
        activeCallback = null;
        try { cb(data); } catch (_) {}
      } else if (!data.alreadyProcessed) {
        // Arka planda kurtarılan satın alma: sayfayı tazele
        setTimeout(() => { try { window.location.reload(); } catch (_) {} }, 1200);
      }
    } catch (_) {
      notifyUser('Sunucuya bağlanılamadı. Satın alman güvende, tekrar denendiğinde hesabına işlenecektir.', true);
    } finally {
      verifyInFlight = false;
    }
  }

  window.__onPlayPurchaseResult = function (ev) {
    if (!ev) return;
    if (!ev.ok) {
      activeCallback = null;
      if (ev.code === 'USER_CANCELED') return;
      notifyUser(ev.message || 'Google Play satın alma tamamlanamadı.', true);
      return;
    }
    if (ev.productId && ev.purchaseToken) {
      verifyOnServer(ev.productId, ev.purchaseToken);
    }
  };

  function buy(productId, onSuccess) {
    if (!productId) return;
    if (!isNativeBillingAvailable()) {
      notifyUser('Satın alma işlemleri yalnızca Android Google Play uygulaması üzerinden yapılmaktadır.', false);
      return;
    }
    activeCallback = typeof onSuccess === 'function' ? onSuccess : null;
    let accountRef = '';
    try {
      const p = JSON.parse(localStorage.getItem('sp_player') || '{}');
      if (p && p.id) accountRef = 'sp_' + String(p.id);
    } catch (_) {}
    try {
      window.SeaPiratesBilling.purchaseProduct(String(productId), accountRef);
    } catch (_) {
      activeCallback = null;
      notifyUser('Google Play ödeme ekranı başlatılamadı.', true);
    }
  }

  function checkPending() {
    if (!isNativeBillingAvailable()) return;
    if (!localStorage.getItem('sp_token')) return;
    try {
      if (typeof window.SeaPiratesBilling.queryPendingPurchases === 'function') {
        window.SeaPiratesBilling.queryPendingPurchases();
      }
    } catch (_) {}
  }

  window.SeaPiratesPay = {
    isNative: isNativeBillingAvailable,
    buy,
    checkPending
  };

  // Yarım kalmış (ödeme yapılmış ama internet kopmuş) Google Play satın alımlarını otomatik kurtar
  setTimeout(checkPending, 2500);
})();
