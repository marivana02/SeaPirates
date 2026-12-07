const admin = require('firebase-admin');
const path = require('path');
const pool = require('../config/db');

let initialized = false;

// Aynı bildirimin art arda / çift gitmesini önleyen 30 saniyelik deduplikasyon önbelleği
const recentBroadcastCache = new Map();
const DEDUP_WINDOW_MS = 30000;

function isDuplicateBroadcast(dedupKey) {
  const now = Date.now();
  // Eski kayıtları temizle
  for (const [k, ts] of recentBroadcastCache.entries()) {
    if (now - ts > DEDUP_WINDOW_MS) recentBroadcastCache.delete(k);
  }
  const lastSent = recentBroadcastCache.get(dedupKey);
  if (lastSent && now - lastSent < DEDUP_WINDOW_MS) {
    console.log(`[FCM] Çift bildirim engellendi (dedupKey=${dedupKey})`);
    return true;
  }
  recentBroadcastCache.set(dedupKey, now);
  return false;
}

function initFirebase() {
  if (initialized) return true;
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (!serviceAccountPath) {
    console.warn('[FCM] FIREBASE_SERVICE_ACCOUNT_PATH not set — push disabled');
    return false;
  }
  try {
    const saPath = path.resolve(serviceAccountPath);
    const serviceAccount = require(saPath);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    initialized = true;
    console.log('[FCM] Firebase initialized');
    return true;
  } catch (err) {
    console.error('[FCM] Init error:', err.message);
    return false;
  }
}

function getNotificationTag(type, params = {}) {
  if (type === 'admiral_spawn') {
    return `admiral_spawn_map_${params.map || 1}`;
  }
  if (type === 'tiamat_spawn') {
    return 'tiamat_spawn_global';
  }
  if (type === 'event_start') {
    return `event_start_${params.eventType || 'special'}`;
  }
  if (type === 'inactive_reminder') {
    return 'inactive_reminder';
  }
  return `${type}_ alert`;
}

function buildMessage(token, type, params, title, body) {
  // Sabit tag sayesinde aynı olay için cihaza 2 bildirim gelse bile Android tek bildirimde birleştirir
  const tag = getNotificationTag(type, params);
  return {
    token,
    notification: {
      title,
      body
    },
    android: {
      priority: 'high',
      collapseKey: tag,
      notification: {
        channelId: 'Push Notifications',
        priority: 'high',
        sound: 'default',
        color: '#f0c040',
        tag
      }
    },
    data: {
      type: String(type),
      params: JSON.stringify(params || {})
    }
  };
}

function getNotificationText(type, params = {}) {
  switch (type) {
    case 'tiamat_spawn':
      return {
        title: '🐉 KARA SULAR KAYNIYOR: TİAMAT UYANDI!',
        body: 'Kaptan! Kadim deniz ejderi Tiamat Harita 10 derinliklerinden yükseldi. Top lumbarlarını aç, barutları hazırla ve ganimetten payını al!'
      };

    case 'admiral_spawn': {
      const aName = params.name || 'Korsan Amirali';
      const mapStr = `${params.map || '?'}-${params.sub || '1'}`;
      return {
        title: `⚓ GÖZCÜ HAYKIRIYOR: ${aName.toUpperCase()} UFUKTA!`,
        body: `Kaptan! ${aName} sancak gemisiyle Harita ${mapStr} sularına demir attı. Yelkenleri fora et, gülleni sür ve hazinesini yağmala!`
      };
    }

    case 'event_start': {
      const evName = params.name || 'Büyük Korsan Etkinliği';
      const evMult = params.mult ? `${params.mult}x ` : '';
      const evType = params.eventType || '';
      if (evType === 'npc_reward') {
        return {
          title: `🪙 ALTIN ÇAĞI BAŞLADI: ${evName.toUpperCase()}!`,
          body: `Kaptan! Denizlerde ganimet bolluğu var! Batırdığın her NPC gemisinden ${evMult}Altın, İnci ve TP kazanma fırsatı başladı. Demir al!`
        };
      }
      if (evType === 'elp_reward') {
        return {
          title: `🏆 ELİT SANCAK YÜKSELİYOR: ${evName.toUpperCase()}!`,
          body: `Kaptan! Açık denizlerde yapacağın atışlardan ${evMult}Elit Puanı (ELP) kazanma vakti! Rütbeni ve elit gemini yükseltmek için hemen denize açıl!`
        };
      }
      if (evType === 'damage') {
        return {
          title: `💣 BARUT FIÇILARI ATEŞLENDİ: ${evName.toUpperCase()}!`,
          body: `Kaptan! Patlayan Güllelerin yıkım gücü ${evMult}katına çıktı! Düşman filolarını ve Amiralleri denizin dibine göndermek için tam zamanı!`
        };
      }
      return {
        title: `🏴‍☠️ KORSAN KONSEYİ DUYURUSU: ${evName.toUpperCase()}!`,
        body: params.description || `Kaptan! Denizlerde özel etkinlik başladı. Yelkenleri rüzgara ver ve bu fırsatı kaçırma!`
      };
    }

    case 'inactive_reminder':
      return {
        title: '🏴‍☠️ TAYFA SENİ BEKLİYOR KAPTAN!',
        body: 'Gemi limanda çürüyor, rakip korsanlar hazineleri yağmalıyor! Demir al, topları doldur ve açık denizlerin hakimi kimmiş herkese göster!'
      };

    default:
      return {
        title: '🏴‍☠️ SeaPirates',
        body: 'Kaptan, açık denizlerde yeni bir macera seni bekliyor!'
      };
  }
}

async function sendPush(playerId, type, params = {}) {
  if (!initFirebase()) return;
  try {
    // DISTINCT token ile aynı oyuncuya ait mükerrer kayıtları tekilleştir
    const res = await pool.query('SELECT DISTINCT token FROM fcm_tokens WHERE player_id = $1', [playerId]);
    if (res.rows.length === 0) return;

    const tr = getNotificationText(type, params);
    const uniqueTokens = [...new Set(res.rows.map(r => r.token).filter(Boolean))];

    for (const token of uniqueTokens) {
      try {
        await admin.messaging().send(buildMessage(token, type, params, tr.title, tr.body));
      } catch (err) {
        if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered') {
          await pool.query('DELETE FROM fcm_tokens WHERE token = $1', [token]);
        }
      }
    }
  } catch (err) {
    console.error('[FCM] sendPush error:', err.message);
  }
}

async function sendPushToAll(type, params = {}, mapLevel, subMap) {
  if (!initFirebase()) return;
  try {
    const dedupKey = `${type}:${mapLevel || 'all'}:${subMap || 'all'}:${params.name || ''}`;
    if (isDuplicateBroadcast(dedupKey)) return;

    let query = 'SELECT DISTINCT token FROM fcm_tokens';
    let queryParams = [];
    if (mapLevel != null) {
      query = `SELECT DISTINCT ft.token FROM fcm_tokens ft JOIN players p ON p.id = ft.player_id WHERE ABS(p.current_map_level - $1) <= 1`;
      queryParams = [mapLevel];
      if (subMap != null && mapLevel <= 4) {
        query += ` AND p.current_map_sub = $${queryParams.length + 1}`;
        queryParams.push(subMap);
      }
    }
    const res = await pool.query(query, queryParams);
    if (res.rows.length === 0) return;

    const tr = getNotificationText(type, params);
    const uniqueTokens = [...new Set(res.rows.map(r => r.token).filter(Boolean))];

    for (const token of uniqueTokens) {
      try {
        await admin.messaging().send(buildMessage(token, type, params, tr.title, tr.body));
      } catch (err) {
        if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered') {
          await pool.query('DELETE FROM fcm_tokens WHERE token = $1', [token]);
        }
      }
    }
  } catch (err) {
    console.error('[FCM] sendPushToAll error:', err.message);
  }
}

async function sendPushToAllCustom(title, body, type = 'custom', params = {}) {
  if (!initFirebase()) return;
  try {
    const dedupKey = `custom:${title}:${body}`;
    if (isDuplicateBroadcast(dedupKey)) return;

    const res = await pool.query('SELECT DISTINCT token FROM fcm_tokens');
    if (res.rows.length === 0) return;
    const uniqueTokens = [...new Set(res.rows.map(r => r.token).filter(Boolean))];

    for (const token of uniqueTokens) {
      try {
        await admin.messaging().send(buildMessage(token, type, params, title, body));
      } catch (err) {
        if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered') {
          await pool.query('DELETE FROM fcm_tokens WHERE token = $1', [token]);
        }
      }
    }
  } catch (err) {
    console.error('[FCM] sendPushToAllCustom error:', err.message);
  }
}

module.exports = { sendPush, sendPushToAll, sendPushToAllCustom, getNotificationText };
