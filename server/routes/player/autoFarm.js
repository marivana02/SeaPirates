const express = require('express');
const router = express.Router();
const pool = require('../../config/db');
const authMiddleware = require('../../middleware/auth');

const NORMAL_DAILY_LIMIT_SEC = 2 * 60 * 60; // 2 saat/gün (normal oyuncu)
const VIP_DAILY_LIMIT_SEC = 4 * 60 * 60;    // 4 saat/gün (VIP oyuncu)

// Son heartbeat zamanı takibi (istemci manipülasyonuna karşı sunucu-zaman doğrulaması)
const lastHeartbeatByPlayer = new Map();

async function getAutoFarmState(playerId) {
  const res = await pool.query(
    `SELECT hp, max_hp, vip_until, current_map_level,
            auto_farm_date, auto_farm_used_sec,
            (auto_farm_date IS DISTINCT FROM CURRENT_DATE) AS needs_reset
     FROM players WHERE id = $1`,
    [playerId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  const isVip = !!(row.vip_until && new Date(row.vip_until) > new Date());
  const dailyLimitSec = isVip ? VIP_DAILY_LIMIT_SEC : NORMAL_DAILY_LIMIT_SEC;
  let usedSec = row.needs_reset ? 0 : Math.max(0, parseInt(row.auto_farm_used_sec, 10) || 0);
  if (row.needs_reset) {
    await pool.query(
      'UPDATE players SET auto_farm_date = CURRENT_DATE, auto_farm_used_sec = 0 WHERE id = $1',
      [playerId]
    );
  }
  const remainingSec = Math.max(0, dailyLimitSec - usedSec);
  return {
    isVip,
    dailyLimitSec,
    usedSec,
    remainingSec,
    hp: parseInt(row.hp, 10) || 0,
    maxHp: parseInt(row.max_hp, 10) || 10000,
    currentMapLevel: parseInt(row.current_map_level, 10) || 1
  };
}

// GET /api/player/autofarm/status — günlük kota + canlı gülle/eşya stoğu + top kontrolü
router.get('/autofarm/status', authMiddleware, async (req, res) => {
  try {
    const playerId = req.player.id;
    const state = await getAutoFarmState(playerId);
    if (!state) return res.status(404).json({ error: 'Player not found' });

    const [ammoRes, itemRes, cannonRes] = await Promise.all([
      pool.query('SELECT ammo_type, quantity FROM player_ammo WHERE player_id = $1', [playerId]),
      pool.query("SELECT item_type, quantity FROM player_items WHERE player_id = $1 AND item_type IN ('barut', 'zirh')", [playerId]),
      pool.query('SELECT COALESCE(SUM(equipped), 0) AS total FROM player_cannons WHERE player_id = $1', [playerId])
    ]);

    const ammo = { 1: 0, 2: 0, 3: 0 };
    ammoRes.rows.forEach(r => { ammo[parseInt(r.ammo_type, 10)] = parseInt(r.quantity, 10) || 0; });

    const items = { barut: 0, zirh: 0 };
    itemRes.rows.forEach(r => { items[r.item_type] = parseInt(r.quantity, 10) || 0; });

    const hasCannons = (parseInt(cannonRes.rows[0]?.total, 10) || 0) > 0;

    res.json({
      ...state,
      ammo,
      items,
      hasCannons
    });
  } catch (err) {
    console.error('[AUTOFARM] status err:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/player/autofarm/heartbeat — açık ekran oto farm süresini günlük kotadan düşer
router.post('/autofarm/heartbeat', authMiddleware, async (req, res) => {
  try {
    const playerId = req.player.id;
    const now = Date.now();
    const prevTs = lastHeartbeatByPlayer.get(playerId) || 0;
    lastHeartbeatByPlayer.set(playerId, now);

    const requested = Math.max(1, Math.min(30, Math.round(Number(req.body?.elapsedSec) || 10)));
    // Sunucu saatine göre makul üst sınır (sayfa geçişinde 2-30sn)
    const wallElapsed = prevTs > 0 ? Math.max(1, Math.min(30, Math.round((now - prevTs) / 1000))) : requested;
    const addSec = prevTs > 0 ? Math.min(requested, wallElapsed + 2) : requested;

    const pRes = await pool.query(
      `UPDATE players
       SET auto_farm_used_sec = CASE
             WHEN auto_farm_date IS DISTINCT FROM CURRENT_DATE THEN $2::int
             ELSE LEAST(auto_farm_used_sec + $2::int, CASE WHEN vip_until > NOW() THEN $4::int ELSE $3::int END)
           END,
           auto_farm_date = CURRENT_DATE
       WHERE id = $1
       RETURNING vip_until, auto_farm_used_sec`,
      [playerId, addSec, NORMAL_DAILY_LIMIT_SEC, VIP_DAILY_LIMIT_SEC]
    );

    if (pRes.rows.length === 0) return res.status(404).json({ error: 'Player not found' });
    const row = pRes.rows[0];
    const isVip = !!(row.vip_until && new Date(row.vip_until) > new Date());
    const dailyLimitSec = isVip ? VIP_DAILY_LIMIT_SEC : NORMAL_DAILY_LIMIT_SEC;
    const usedSec = Math.max(0, parseInt(row.auto_farm_used_sec, 10) || 0);
    const remainingSec = Math.max(0, dailyLimitSec - usedSec);

    res.json({
      isVip,
      dailyLimitSec,
      usedSec,
      remainingSec,
      exhausted: remainingSec <= 0
    });
  } catch (err) {
    console.error('[AUTOFARM] heartbeat err:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
