'use strict';

const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const authMiddleware = require('../middleware/auth');
const { addLogbookEntry } = require('../helpers/logbook');
const {
  ALL_PRODUCT_IDS,
  PRODUCT_ID_SET,
  verifyOneTimeProductPurchase,
  consumeOneTimeProductServer,
  deliverProductReward
} = require('../helpers/googlePlayBilling');

// GET /api/billing/catalog — Desteklenen Google Play ürün ID'leri + alınmış tek seferlik paketler
router.get('/catalog', authMiddleware, async (req, res) => {
  try {
    const ownedRes = await pool.query(
      "SELECT item_type FROM player_items WHERE player_id = $1 AND item_type IN ('starter_basic', 'starter_medium', 'starter_premium')",
      [req.player.id]
    );
    res.json({
      ok: true,
      productIds: ALL_PRODUCT_IDS,
      ownedStarters: ownedRes.rows.map(r => r.item_type)
    });
  } catch (err) {
    console.error('[BILLING] catalog error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/billing/verify — Google Play Billing v8 satın alma makbuzunu sunucuda doğrula & ödülü teslim et
router.post('/verify', authMiddleware, async (req, res) => {
  const playerId = req.player.id;
  const productId = req.body && req.body.productId ? String(req.body.productId).trim() : '';
  const purchaseToken = req.body && req.body.purchaseToken ? String(req.body.purchaseToken).trim() : '';

  if (!PRODUCT_ID_SET.has(productId) || purchaseToken.length < 10) {
    return res.status(400).json({ error: 'Geçersiz ürün veya satın alma makbuzu.' });
  }

  try {
    // 1. Daha önce işlenmiş token mı kontrol et (idempotent — internet koptuysa güvenle tekrar çağrılabilir!)
    const dupCheck = await pool.query(
      'SELECT id, player_id, product_id FROM play_purchases WHERE purchase_token = $1 LIMIT 1',
      [purchaseToken]
    );
    if (dupCheck.rows.length > 0) {
      const existing = dupCheck.rows[0];
      if (existing.player_id === playerId) {
        return res.json({ ok: true, alreadyProcessed: true, productId, consumeToken: purchaseToken });
      }
      return res.status(409).json({ error: 'Bu satın alma makbuzu başka bir hesapta kullanılmış.' });
    }

    // 2. Google Play Developer API v3 ile canlı doğrulama
    const verification = await verifyOneTimeProductPurchase(productId, purchaseToken);
    if (!verification.valid) {
      return res.status(400).json({
        error: verification.error || 'Google Play satın alma doğrulanamadı.',
        code: 'PLAY_VERIFY_FAILED'
      });
    }

    // 3. Tek transaction içinde makbuzu kaydet (UNIQUE) + ödülü teslim et
    const client = await pool.connect();
    let rewardInfo = null;
    try {
      await client.query('BEGIN');

      const ins = await client.query(
        `INSERT INTO play_purchases (player_id, product_id, purchase_token, order_id, purchase_state, is_test)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (purchase_token) DO NOTHING
         RETURNING id`,
        [
          playerId,
          productId,
          purchaseToken,
          verification.orderId,
          verification.purchaseState,
          verification.purchaseType === 0
        ]
      );
      if (ins.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.json({ ok: true, alreadyProcessed: true, productId, consumeToken: purchaseToken });
      }

      rewardInfo = await deliverProductReward(client, playerId, productId);
      if (rewardInfo && rewardInfo.alreadyOwned) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Bu tek seferlik paketi zaten satın aldın!' });
      }

      await client.query(
        'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
        [
          playerId,
          'play_purchase',
          JSON.stringify({
            productId,
            orderId: verification.orderId,
            isTest: verification.purchaseType === 0,
            reward: rewardInfo
          }),
          req.ip
        ]
      );

      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }

    // 4. Sunucu tarafında da consume çağrısı yap (tek seferlik ürünler hariç tekrar alınabilsin)
    consumeOneTimeProductServer(productId, purchaseToken).catch(() => {});

    // 5. Seyir defteri + güncel oyuncu bakiyesi
    addLogbookEntry(
      pool,
      playerId,
      'shop',
      'play_purchase',
      `Google Play satın alma tamamlandı: ${rewardInfo.label || productId}`,
      { productId, orderId: verification.orderId }
    );

    const pRes = await pool.query(
      'SELECT gold, pearl, vip_until, COALESCE(event_cookies, 0) AS cookies, COALESCE(event_cursed_souls, 0) AS cursed_souls FROM players WHERE id = $1',
      [playerId]
    );
    const pr = pRes.rows[0] || {};

    res.json({
      ok: true,
      productId,
      consumeToken: purchaseToken,
      reward: rewardInfo,
      gold: parseInt(pr.gold, 10) || 0,
      pearl: parseInt(pr.pearl, 10) || 0,
      vipUntil: pr.vip_until || null,
      cookies: parseInt(pr.cookies, 10) || 0,
      cursedSouls: parseInt(pr.cursed_souls, 10) || 0
    });
  } catch (err) {
    console.error('[BILLING] verify error:', err);
    res.status(500).json({ error: 'Ödeme doğrulama sırasında sunucu hatası oluştu.' });
  }
});

module.exports = router;
