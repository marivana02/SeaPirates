'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { STARTER_PACKS } = require('../config/starterPacks');
const { VIP_PRICES } = require('../config/vipPrices');
const { WINTER_PAID_PACKS } = require('./winterEvent');
const { CALYPSO_PAID_PACKS } = require('./calypsoEvent');

const PACKAGE_NAME = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.seapirates.game';
const KEY_FILE_PATH = process.env.GOOGLE_PLAY_KEY_PATH
  ? path.resolve(__dirname, '..', process.env.GOOGLE_PLAY_KEY_PATH)
  : path.resolve(__dirname, '../config/google-play-key.json');

const ALL_PRODUCT_IDS = [
  'vip_7day', 'vip_30day', 'vip_90day',
  'starter_basic', 'starter_medium', 'starter_premium',
  'winter_pack_1', 'winter_pack_2', 'winter_pack_3',
  'calypso_pack_1', 'calypso_pack_2', 'calypso_pack_3'
];

const PRODUCT_ID_SET = new Set(ALL_PRODUCT_IDS);

let _cachedKey = null;
let _cachedToken = null;
let _cachedTokenExp = 0;

function loadServiceAccountKey() {
  if (_cachedKey) return _cachedKey;
  if (!fs.existsSync(KEY_FILE_PATH)) {
    throw new Error('Google Play Service Account key file not found');
  }
  _cachedKey = JSON.parse(fs.readFileSync(KEY_FILE_PATH, 'utf8'));
  return _cachedKey;
}

async function getGoogleAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_cachedToken && now < _cachedTokenExp - 120) {
    return _cachedToken;
  }
  const key = loadServiceAccountKey();
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = b64u({ alg: 'RS256', typ: 'JWT' });
  const claim = b64u({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claim}`), key.private_key).toString('base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth2 failed: ${data.error_description || data.error || res.status}`);
  }
  _cachedToken = data.access_token;
  _cachedTokenExp = now + (parseInt(data.expires_in, 10) || 3500);
  return _cachedToken;
}

async function verifyOneTimeProductPurchase(productId, purchaseToken) {
  const accessToken = await getGoogleAccessToken();
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PACKAGE_NAME)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      valid: false,
      status: res.status,
      error: (data.error && data.error.message) || `Google Play API HTTP ${res.status}`
    };
  }
  // purchaseState: 0 = Purchased, 1 = Canceled, 2 = Pending
  const purchaseState = parseInt(data.purchaseState, 10);
  if (purchaseState !== 0) {
    return {
      valid: false,
      purchaseState,
      error: purchaseState === 2 ? 'Ödeme henüz beklemede (Pending).' : 'Ödeme iptal edilmiş veya geçersiz.'
    };
  }
  return {
    valid: true,
    purchaseState,
    consumptionState: parseInt(data.consumptionState, 10) || 0,
    acknowledgementState: parseInt(data.acknowledgementState, 10) || 0,
    orderId: data.orderId || null,
    purchaseType: data.purchaseType != null ? parseInt(data.purchaseType, 10) : null, // 0 = Test (Sandbox)
    raw: data
  };
}

async function consumeOneTimeProductServer(productId, purchaseToken) {
  try {
    const accessToken = await getGoogleAccessToken();
    const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PACKAGE_NAME)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`;
    await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  } catch (_) {}
}

async function ensureBillingSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS play_purchases (
      id SERIAL PRIMARY KEY,
      player_id INTEGER NOT NULL,
      product_id VARCHAR(64) NOT NULL,
      purchase_token TEXT NOT NULL UNIQUE,
      order_id VARCHAR(128),
      purchase_state INTEGER NOT NULL DEFAULT 0,
      is_test BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_play_purchases_player ON play_purchases (player_id, created_at DESC)');
}

async function addAmmo(client, playerId, ammoType, qty) {
  if (!qty || qty <= 0) return;
  await client.query(
    `INSERT INTO player_ammo (player_id, ammo_type, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = player_ammo.quantity + EXCLUDED.quantity`,
    [playerId, parseInt(ammoType, 10), qty]
  );
}

async function addItem(client, playerId, itemType, qty) {
  if (!qty || qty <= 0) return;
  await client.query(
    `INSERT INTO player_items (player_id, item_type, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (player_id, item_type) DO UPDATE SET quantity = player_items.quantity + EXCLUDED.quantity`,
    [playerId, String(itemType), qty]
  );
}

async function addCannon(client, playerId, cannonType, qty) {
  if (!qty || qty <= 0) return;
  const ex = await client.query(
    'SELECT id FROM player_cannons WHERE player_id = $1 AND cannon_type = $2',
    [playerId, parseInt(cannonType, 10)]
  );
  if (ex.rows.length > 0) {
    await client.query('UPDATE player_cannons SET quantity = quantity + $1 WHERE id = $2', [qty, ex.rows[0].id]);
  } else {
    await client.query(
      'INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped) VALUES ($1, $2, $3, 0)',
      [playerId, parseInt(cannonType, 10), qty]
    );
  }
}

async function deliverProductReward(client, playerId, productId) {
  // 1. VIP Paketleri (vip_7day, vip_30day, vip_90day)
  const vipMap = { vip_7day: 7, vip_30day: 30, vip_90day: 90 };
  if (vipMap[productId]) {
    const days = vipMap[productId];
    const r = await client.query(
      `UPDATE players
       SET vip_until = CASE
         WHEN vip_until IS NOT NULL AND vip_until > NOW() THEN vip_until + ($1 || ' days')::INTERVAL
         ELSE NOW() + ($1 || ' days')::INTERVAL
       END
       WHERE id = $2
       RETURNING vip_until`,
      [String(days), playerId]
    );
    return {
      kind: 'vip',
      label: `${days} Gün VIP`,
      days,
      vipUntil: r.rows[0]?.vip_until || null
    };
  }

  // 2. Başlangıç Paketleri (starter_basic, starter_medium, starter_premium)
  const starterMap = {
    starter_basic: STARTER_PACKS.basic,
    starter_medium: STARTER_PACKS.medium,
    starter_premium: STARTER_PACKS.premium
  };
  if (starterMap[productId]) {
    const pack = starterMap[productId];
    const stampKey = 'starter_' + pack.id;
    const stampRes = await client.query(
      `INSERT INTO player_items (player_id, item_type, quantity) VALUES ($1, $2, 1)
       ON CONFLICT (player_id, item_type) DO NOTHING RETURNING id`,
      [playerId, stampKey]
    );
    if (stampRes.rows.length === 0) {
      return { alreadyOwned: true, label: pack.name };
    }
    const items = pack.items;
    await client.query(
      'UPDATE players SET gold = gold + $1, pearl = pearl + $2 WHERE id = $3',
      [items.gold || 0, items.pearl || 0, playerId]
    );
    if (items.ammo) {
      for (const [t, q] of Object.entries(items.ammo)) await addAmmo(client, playerId, t, q);
    }
    if (items.items) {
      for (const [t, q] of Object.entries(items.items)) await addItem(client, playerId, t, q);
    }
    if (items.cannons) {
      for (const [t, q] of Object.entries(items.cannons)) await addCannon(client, playerId, t, q);
    }
    if (pack.design) {
      await client.query(
        'INSERT INTO player_designs (player_id, design_key) VALUES ($1, $2) ON CONFLICT (player_id, design_key) DO NOTHING',
        [playerId, pack.design]
      );
    }
    return { kind: 'starter', label: pack.name, packId: pack.id };
  }

  // 3. Kış Etkinliği Paketleri (winter_pack_1..3)
  const winterPack = WINTER_PAID_PACKS.find(p => p.id === productId);
  if (winterPack) {
    for (const c of (winterPack.contents || [])) {
      if (c.key === 'winter_loot_cookie') {
        await client.query('UPDATE players SET event_cookies = COALESCE(event_cookies, 0) + $1 WHERE id = $2', [c.qty, playerId]);
      } else if (c.key === 'winter_loot_snow_ammo') {
        await addAmmo(client, playerId, 4, c.qty);
      } else if (c.key === 'bm_item_winter_key') {
        await addItem(client, playerId, 'winter_key', c.qty);
      } else if (c.key === 'winter_loot_barut') {
        await addItem(client, playerId, 'barut', c.qty);
      } else if (c.key === 'winter_loot_zirh') {
        await addItem(client, playerId, 'zirh', c.qty);
      } else if (c.key === 'bm_item_cannon_60') {
        await addCannon(client, playerId, 3, c.qty);
      }
    }
    return { kind: 'winter', label: winterPack.id };
  }

  // 4. Kalipso Etkinliği Paketleri (calypso_pack_1..3)
  const calypsoPack = CALYPSO_PAID_PACKS.find(p => p.id === productId);
  if (calypsoPack) {
    for (const c of (calypsoPack.contents || [])) {
      if (c.key === 'calypso_loot_cursed_soul') {
        await client.query('UPDATE players SET event_cursed_souls = COALESCE(event_cursed_souls, 0) + $1 WHERE id = $2', [c.qty, playerId]);
      } else if (c.key === 'calypso_loot_heartbreaker') {
        await addAmmo(client, playerId, 5, c.qty);
      } else if (c.key === 'bm_item_winter_key') {
        await addItem(client, playerId, 'calypso_key', c.qty);
      } else if (c.key === 'bm_item_unstoppable') {
        await addItem(client, playerId, 'unstoppable', c.qty);
      } else if (c.key === 'bm_item_cannon_60') {
        await addCannon(client, playerId, 3, c.qty);
      }
    }
    return { kind: 'calypso', label: calypsoPack.id };
  }

  throw new Error(`Unknown productId: ${productId}`);
}

module.exports = {
  PACKAGE_NAME,
  ALL_PRODUCT_IDS,
  PRODUCT_ID_SET,
  VIP_PRICES,
  ensureBillingSchema,
  verifyOneTimeProductPurchase,
  consumeOneTimeProductServer,
  deliverProductReward
};
