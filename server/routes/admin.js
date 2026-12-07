const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const authMiddleware = require('../middleware/auth');
const adminMiddleware = require('../middleware/admin');
const { asyncHandler } = require('../middleware/errorHandler');
const BOT_CONFIG = require('../config/botConfig');
const { getAdmiralBotStatus, resetAdmiralBotRuntimeState } = require('../bots/botAdmirals');
const { getTiamatBotStatus, resetTiamatBotRuntimeState } = require('../bots/botTiamat');

router.use(authMiddleware, adminMiddleware);

// 1. CANLI DASHBOARD ÖZETİ + BOSS DURUMLARI
router.get('/overview', asyncHandler(async (req, res) => {
  const [statsRes, fightsRes, tiamatRes, admiralsRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE COALESCE(is_bot, false) = false) AS total_real_players,
        COUNT(*) FILTER (WHERE COALESCE(is_bot, false) = true) AS total_bots,
        COUNT(*) FILTER (WHERE COALESCE(is_bot, false) = false AND (is_online = true OR last_seen > NOW() - INTERVAL '5 minutes')) AS online_players,
        COUNT(*) FILTER (WHERE COALESCE(is_bot, false) = false AND vip_until > NOW()) AS vip_players,
        COUNT(*) FILTER (WHERE is_banned = true) AS banned_players
      FROM players
    `),
    pool.query(`SELECT COUNT(*) AS active_fights FROM active_fights`),
    pool.query(`
      SELECT t.hp, t.current_hp, t.respawn_at, t.spawn_generation,
             (SELECT COUNT(*) FROM tiamat_damage td WHERE td.spawn_generation = t.spawn_generation AND td.damage_dealt > 0) AS attackers
      FROM tiamat t WHERE t.id = 1
    `),
    pool.query(`
      SELECT b.map_level, b.name, b.hp AS max_hp, b.required_kills,
             COALESCE(kc.kill_count, 0) AS kill_count,
             COALESCE(kc.is_spawned, false) AS is_spawned,
             kc.spawned_sub_map,
             kc.boss_current_hp,
             (SELECT COUNT(*) FROM admiral_damage ad WHERE ad.map_level = b.map_level AND ad.damage_dealt > 0) AS attackers
      FROM bosses b
      LEFT JOIN npc3_kill_counter kc ON kc.map_level = b.map_level
      ORDER BY b.map_level ASC
    `)
  ]);

  const st = statsRes.rows[0] || {};
  res.json({
    stats: {
      totalRealPlayers: parseInt(st.total_real_players) || 0,
      totalBots: parseInt(st.total_bots) || 0,
      onlinePlayers: parseInt(st.online_players) || 0,
      vipPlayers: parseInt(st.vip_players) || 0,
      bannedPlayers: parseInt(st.banned_players) || 0,
      activeFights: parseInt(fightsRes.rows[0]?.active_fights) || 0
    },
    tiamat: tiamatRes.rows[0] || null,
    admirals: admiralsRes.rows
  });
}));

// 2. OYUNCU LİSTESİ (Filtre + Sıralama)
router.get('/players', asyncHandler(async (req, res) => {
  const { search = '', filter = 'real', sort = 'id_desc', page = 1, limit = 50 } = req.query;
  const lim = Math.min(200, Math.max(10, parseInt(limit) || 50));
  const pg = Math.max(1, parseInt(page) || 1);
  const offset = (pg - 1) * lim;

  const conditions = [];
  const params = [];

  if (search && search.trim()) {
    const s = search.trim();
    params.push(`%${s.toLowerCase()}%`);
    params.push(s);
    conditions.push(`(LOWER(username) LIKE $${params.length - 1} OR LOWER(COALESCE(display_name, '')) LIKE $${params.length - 1} OR LOWER(COALESCE(email, '')) LIKE $${params.length - 1} OR CAST(id AS TEXT) = $${params.length})`);
  }

  if (filter === 'real') {
    conditions.push(`COALESCE(is_bot, false) = false`);
  } else if (filter === 'online') {
    conditions.push(`COALESCE(is_bot, false) = false AND (is_online = true OR last_seen > NOW() - INTERVAL '5 minutes')`);
  } else if (filter === 'vip') {
    conditions.push(`vip_until > NOW()`);
  } else if (filter === 'banned') {
    conditions.push(`is_banned = true`);
  } else if (filter === 'admin') {
    conditions.push(`is_admin = true`);
  } else if (filter === 'bots') {
    conditions.push(`COALESCE(is_bot, false) = true`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sortMap = {
    id_desc: 'id DESC',
    id_asc: 'id ASC',
    last_seen: 'last_seen DESC NULLS LAST, id DESC',
    gold_desc: 'gold DESC, id DESC',
    pearl_desc: 'pearl DESC, id DESC',
    level_desc: 'level DESC, xp DESC, id DESC',
    ship_desc: 'ship_level DESC, elite_points DESC, id DESC'
  };
  const orderBy = sortMap[sort] || 'id DESC';

  const countRes = await pool.query(`SELECT COUNT(*) FROM players ${where}`, params);
  const total = parseInt(countRes.rows[0].count) || 0;

  const result = await pool.query(
    `SELECT id, username, display_name, email, level, ship_level, gold, pearl, xp, elite_points,
            hp, max_hp, current_map_level, current_map_sub, vip_until, is_admin, is_banned,
            ban_reason, banned_at, ban_expires_at, created_at, last_seen, is_online,
            COALESCE(is_bot, false) AS is_bot, device_id
     FROM players ${where}
     ORDER BY ${orderBy}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, lim, offset]
  );

  res.json({ players: result.rows, total, page: pg, limit: lim });
}));

// 3. OYUNCU DETAYI + ENVANTER + AKTİF SAVAŞ + LOGLAR
router.get('/players/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;

  const pRes = await pool.query(
    `SELECT id, username, display_name, email, level, ship_level, visual_ship_level, active_design,
            gold, pearl, xp, elite_points, hp, max_hp, vip_until, is_admin, is_banned, ban_reason,
            banned_at, ban_expires_at, created_at, last_seen, is_online, device_id, banned_devices,
            current_map_level, current_map_sub, tower_level, pvp_points,
            claimed_daily_days, claimed_vip_days, COALESCE(is_bot, false) AS is_bot,
            kill_npc, dmg_pve, dmg_amiral
     FROM players WHERE id = $1`,
    [id]
  );

  if (pRes.rows.length === 0) {
    return res.status(404).json({ error: 'Oyuncu bulunamadı' });
  }

  const [cannonsRes, ammoRes, itemsRes, planksRes, fightRes, logsRes] = await Promise.all([
    pool.query('SELECT cannon_type, quantity, equipped FROM player_cannons WHERE player_id = $1 ORDER BY cannon_type', [id]),
    pool.query('SELECT ammo_type, quantity FROM player_ammo WHERE player_id = $1 ORDER BY ammo_type', [id]),
    pool.query('SELECT item_type, quantity FROM player_items WHERE player_id = $1 ORDER BY item_type', [id]),
    pool.query('SELECT plank_type, quantity, equipped FROM player_planks WHERE player_id = $1 ORDER BY plank_type', [id]),
    pool.query('SELECT npc_name, npc_hp, npc_max_hp, player_hp, map_level, is_admiral, is_tiamat, is_pvp, last_activity FROM active_fights WHERE player_id = $1', [id]),
    pool.query('SELECT id, action_type, details, ip, created_at FROM action_logs WHERE player_id = $1 ORDER BY created_at DESC LIMIT 60', [id])
  ]);

  res.json({
    player: pRes.rows[0],
    inventory: {
      cannons: cannonsRes.rows,
      ammo: ammoRes.rows,
      items: itemsRes.rows,
      planks: planksRes.rows
    },
    activeFight: fightRes.rows[0] || null,
    logs: logsRes.rows
  });
}));

// 4. OYUNCU KAYNAK / SEVİYE / PROFİL DÜZENLEME
router.post('/players/:id/update', asyncHandler(async (req, res) => {
  const playerId = parseInt(req.params.id);
  const {
    gold, pearl, xp, elite_points, level, ship_level,
    hp, max_hp, current_map_level, tower_level, pvp_points, display_name, is_admin
  } = req.body;

  const pRes = await pool.query('SELECT id, username FROM players WHERE id = $1', [playerId]);
  if (pRes.rows.length === 0) return res.status(404).json({ error: 'Oyuncu bulunamadı' });

  const fields = [];
  const vals = [];
  const changes = {};

  const addNumField = (col, val, min = 0, max = 2000000000) => {
    if (val !== undefined && val !== null && val !== '') {
      const n = Math.max(min, Math.min(max, parseInt(val)));
      if (!isNaN(n)) {
        vals.push(n);
        fields.push(`${col} = $${vals.length}`);
        changes[col] = n;
      }
    }
  };

  addNumField('gold', gold, 0);
  addNumField('pearl', pearl, 0);
  addNumField('xp', xp, 0);
  addNumField('elite_points', elite_points, 0);
  addNumField('level', level, 1, 10);
  addNumField('ship_level', ship_level, 0, 10);
  addNumField('hp', hp, 0, 10000000);
  addNumField('max_hp', max_hp, 1000, 10000000);
  addNumField('current_map_level', current_map_level, 1, 10);
  addNumField('tower_level', tower_level, 1, 100);
  addNumField('pvp_points', pvp_points, 0, 10000000);

  if (ship_level !== undefined && parseInt(ship_level) >= 1) {
    fields.push(`has_elite_ship = true`);
  }

  if (display_name !== undefined && typeof display_name === 'string' && display_name.trim()) {
    vals.push(display_name.trim().slice(0, 24));
    fields.push(`display_name = $${vals.length}`);
    changes.display_name = display_name.trim().slice(0, 24);
  }

  if (typeof is_admin === 'boolean') {
    vals.push(is_admin);
    fields.push(`is_admin = $${vals.length}`);
    changes.is_admin = is_admin;
  }

  if (fields.length === 0) {
    return res.status(400).json({ error: 'Güncellenecek alan gönderilmedi' });
  }

  vals.push(playerId);
  await pool.query(`UPDATE players SET ${fields.join(', ')} WHERE id = $${vals.length}`, vals);

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_edit', JSON.stringify({ targetId: playerId, target: pRes.rows[0].username, changes }), req.ip]
  );

  res.json({ success: true, message: `${pRes.rows[0].username} güncellendi` });
}));

// 5. OYUNCUYA GÜLLE / BARUT / ZIRH / TOP EKLEME
router.post('/players/:id/grant-item', asyncHandler(async (req, res) => {
  const playerId = parseInt(req.params.id);
  const { category, type, quantity } = req.body;
  const qty = parseInt(quantity);
  if (!playerId || !category || !qty || isNaN(qty)) {
    return res.status(400).json({ error: 'Geçersiz parametreler' });
  }

  const pRes = await pool.query('SELECT id, username FROM players WHERE id = $1', [playerId]);
  if (pRes.rows.length === 0) return res.status(404).json({ error: 'Oyuncu bulunamadı' });

  if (category === 'ammo') {
    const ammoType = parseInt(type);
    await pool.query(
      `INSERT INTO player_ammo (player_id, ammo_type, quantity) VALUES ($1, $2, GREATEST(0, $3))
       ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = GREATEST(0, player_ammo.quantity + $3)`,
      [playerId, ammoType, qty]
    );
  } else if (category === 'item') {
    await pool.query(
      `INSERT INTO player_items (player_id, item_type, quantity) VALUES ($1, $2, GREATEST(0, $3))
       ON CONFLICT (player_id, item_type) DO UPDATE SET quantity = GREATEST(0, player_items.quantity + $3)`,
      [playerId, String(type), qty]
    );
  } else if (category === 'cannon') {
    const cannonType = parseInt(type);
    await pool.query(
      `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped) VALUES ($1, $2, GREATEST(0, $3), 0)
       ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = GREATEST(0, player_cannons.quantity + $3)`,
      [playerId, cannonType, qty]
    );
  } else {
    return res.status(400).json({ error: 'Bilinmeyen kategori' });
  }

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_grant', JSON.stringify({ targetId: playerId, target: pRes.rows[0].username, category, type, qty }), req.ip]
  );

  res.json({ success: true, message: `${pRes.rows[0].username} envanteri güncellendi` });
}));

// 6. HIZLI AKSİYONLAR (FULL HP TAMİR / TAKILI SAVAŞ BİTİR)
router.post('/players/:id/quick-action', asyncHandler(async (req, res) => {
  const playerId = parseInt(req.params.id);
  const { action } = req.body;

  const pRes = await pool.query('SELECT id, username, max_hp FROM players WHERE id = $1', [playerId]);
  if (pRes.rows.length === 0) return res.status(404).json({ error: 'Oyuncu bulunamadı' });
  const p = pRes.rows[0];

  if (action === 'heal') {
    await pool.query('UPDATE players SET hp = max_hp WHERE id = $1', [playerId]);
    await pool.query('UPDATE active_fights SET player_hp = player_max_hp WHERE player_id = $1', [playerId]);
    return res.json({ success: true, message: `${p.username} canı %100 dolduruldu` });
  }
  if (action === 'unstuck') {
    await pool.query('DELETE FROM active_fights WHERE player_id = $1', [playerId]);
    return res.json({ success: true, message: `${p.username} aktif savaşı sonlandırıldı` });
  }
  if (action === 'kick_session') {
    await pool.query('UPDATE players SET session_counter = COALESCE(session_counter, 0) + 1, is_online = false WHERE id = $1', [playerId]);
    return res.json({ success: true, message: `${p.username} oturumu düşürüldü` });
  }

  res.status(400).json({ error: 'Geçersiz aksiyon' });
}));

// 7. BAN & UNBAN (Cihaz banını da temizler)
router.post('/ban', asyncHandler(async (req, res) => {
  const { player_id, reason, duration_hours, device_ban } = req.body;
  if (!player_id || !reason) {
    return res.status(400).json({ error: 'player_id ve reason gerekli' });
  }

  const pRes = await pool.query('SELECT id, username, device_id FROM players WHERE id = $1', [player_id]);
  if (pRes.rows.length === 0) {
    return res.status(404).json({ error: 'Oyuncu bulunamadı' });
  }

  const player = pRes.rows[0];

  if (duration_hours && duration_hours > 0) {
    const expireAt = new Date(Date.now() + duration_hours * 60 * 60 * 1000);
    await pool.query(
      `UPDATE players SET is_banned = true, ban_reason = $1, banned_at = CURRENT_TIMESTAMP,
       ban_expires_at = $2 WHERE id = $3`,
      [reason, expireAt, player_id]
    );
  } else {
    await pool.query(
      `UPDATE players SET is_banned = true, ban_reason = $1, banned_at = CURRENT_TIMESTAMP,
       ban_expires_at = NULL WHERE id = $2`,
      [reason, player_id]
    );
  }

  if (device_ban && player.device_id) {
    await pool.query(
      `UPDATE players SET banned_devices = array_append(banned_devices, $1) WHERE id = $2 AND (banned_devices IS NULL OR NOT ($1 = ANY(banned_devices)))`,
      [player.device_id, player_id]
    );
  }

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_ban', JSON.stringify({ target: player.username, reason, duration_hours, device_ban }), req.ip]
  );

  res.json({ success: true, message: `${player.username} banlandı` });
}));

router.post('/unban', asyncHandler(async (req, res) => {
  const { player_id } = req.body;
  if (!player_id) {
    return res.status(400).json({ error: 'player_id gerekli' });
  }

  const pRes = await pool.query('SELECT id, username, device_id FROM players WHERE id = $1', [player_id]);
  if (pRes.rows.length === 0) {
    return res.status(404).json({ error: 'Oyuncu bulunamadı' });
  }

  // Hesap banı ile birlikte oyuncunun banned_devices dizisini de temizle
  await pool.query(
    `UPDATE players SET is_banned = false, ban_reason = NULL, banned_at = NULL,
     ban_expires_at = NULL, banned_devices = '{}' WHERE id = $1`,
    [player_id]
  );
  if (pRes.rows[0].device_id) {
    await pool.query(
      `UPDATE players SET banned_devices = array_remove(banned_devices, $1) WHERE banned_devices @> ARRAY[$1]::text[]`,
      [pRes.rows[0].device_id]
    );
  }

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_unban', JSON.stringify({ target: pRes.rows[0].username }), req.ip]
  );

  res.json({ success: true, message: `${pRes.rows[0].username} banı (cihaz dahil) kaldırıldı` });
}));

// 8. VIP EKLEME / SIFIRLAMA
router.post('/vip', asyncHandler(async (req, res) => {
  const { player_id, days } = req.body;
  if (!player_id || days === undefined) {
    return res.status(400).json({ error: 'player_id ve days gerekli' });
  }

  const pRes = await pool.query('SELECT id, username FROM players WHERE id = $1', [player_id]);
  if (pRes.rows.length === 0) {
    return res.status(404).json({ error: 'Oyuncu bulunamadı' });
  }

  const numDays = parseInt(days);
  if (numDays <= 0) {
    await pool.query('UPDATE players SET vip_until = NULL WHERE id = $1', [player_id]);
    await pool.query(
      'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
      [req.player.id, 'admin_vip', JSON.stringify({ target: pRes.rows[0].username, days: 0 }), req.ip]
    );
    return res.json({ success: true, message: `${pRes.rows[0].username} VIP kaldırıldı` });
  }

  await pool.query(
    `UPDATE players
     SET vip_until = CASE
       WHEN vip_until IS NOT NULL AND vip_until > CURRENT_TIMESTAMP
       THEN vip_until + ($1 || ' days')::interval
       ELSE CURRENT_TIMESTAMP + ($1 || ' days')::interval
     END
     WHERE id = $2`,
    [numDays, player_id]
  );

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_vip', JSON.stringify({ target: pRes.rows[0].username, days: numDays }), req.ip]
  );

  res.json({ success: true, message: `${pRes.rows[0].username} -> +${numDays} gün VIP eklendi` });
}));

// 9. İŞLEM GEÇMİŞİ (LOGS)
router.get('/logs', asyncHandler(async (req, res) => {
  const { type, search, page = 1, limit = 100 } = req.query;
  const lim = Math.min(200, Math.max(10, parseInt(limit) || 100));
  const pg = Math.max(1, parseInt(page) || 1);
  const offset = (pg - 1) * lim;

  const conds = [];
  const params = [];
  if (type) {
    params.push(type);
    conds.push(`al.action_type = $${params.length}`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    conds.push(`(LOWER(COALESCE(p.username, '')) LIKE $${params.length} OR LOWER(COALESCE(al.details, '')) LIKE $${params.length} OR LOWER(COALESCE(al.ip, '')) LIKE $${params.length})`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const result = await pool.query(
    `SELECT al.id, al.player_id, p.username, al.action_type, al.details, al.ip, al.created_at
     FROM action_logs al
     LEFT JOIN players p ON p.id = al.player_id
     ${where}
     ORDER BY al.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, lim, offset]
  );

  const countRes = await pool.query(
    `SELECT COUNT(*) FROM action_logs al LEFT JOIN players p ON p.id = al.player_id ${where}`,
    params
  );
  const total = parseInt(countRes.rows[0].count) || 0;

  res.json({ logs: result.rows, total, page: pg, limit: lim });
}));

// 10. BOSS SPAWN & DESPAWN (TIAMAT & AMİRAL)
router.post('/tiamat-spawn', asyncHandler(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE tiamat SET spawn_generation = COALESCE(spawn_generation, 0) + 1, current_hp = hp, respawn_at = NULL, manual_spawn = false WHERE id = 1');
    await client.query('DELETE FROM tiamat_damage');
    await client.query('DELETE FROM active_fights WHERE is_tiamat = TRUE');
    await client.query('COMMIT');
    const { sendPushToAll } = require('../helpers/fcm');
    sendPushToAll('tiamat_spawn', {});
    res.json({ ok: true, message: 'Tiamat spawnlandı, DMG list sıfırlandı ve bildirim gönderildi!' });
  } catch (txErr) {
    await client.query('ROLLBACK');
    console.error('Tiamat spawn error:', txErr);
    res.status(500).json({ error: 'Spawn failed' });
  } finally {
    client.release();
  }
}));

router.post('/tiamat-kill', asyncHandler(async (req, res) => {
  await pool.query("UPDATE tiamat SET current_hp = 0, respawn_at = NOW() + INTERVAL '2 hours' WHERE id = 1");
  await pool.query('DELETE FROM tiamat_damage');
  await pool.query('DELETE FROM active_fights WHERE is_tiamat = TRUE');
  res.json({ ok: true, message: 'Tiamat kaldırıldı ve DMG list sıfırlandı.' });
}));

router.post('/admiral-spawn', asyncHandler(async (req, res) => {
  const mapLevel = parseInt(req.body.mapLevel) || 1;
  const maxSubs = mapLevel <= 4 ? 2 : 1;
  const subMap = Math.floor(Math.random() * maxSubs) + 1;
  const bossRes = await pool.query('SELECT name, hp FROM bosses WHERE map_level = $1', [mapLevel]);
  const bossName = bossRes.rows[0]?.name || 'Amiral';
  const bossHp = parseInt(bossRes.rows[0]?.hp) || 250000;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM admiral_damage WHERE map_level = $1', [mapLevel]);
    await client.query('DELETE FROM active_fights WHERE is_admiral = TRUE AND map_level = $1', [mapLevel]);
    await client.query(
      `INSERT INTO npc3_kill_counter (map_level, kill_count, is_spawned, spawned_sub_map, boss_current_hp, boss_max_hp, last_reset)
       VALUES ($3, 0, TRUE, $1, $2, $2, NOW())
       ON CONFLICT (map_level) DO UPDATE SET
         is_spawned = TRUE, spawned_sub_map = $1, boss_current_hp = $2, boss_max_hp = $2, kill_count = 0, last_reset = NOW()`,
      [subMap, bossHp, mapLevel]
    );
    await client.query('COMMIT');
  } catch (txErr) {
    await client.query('ROLLBACK');
    throw txErr;
  } finally {
    client.release();
  }
  const { sendPushToAll } = require('../helpers/fcm');
  sendPushToAll('admiral_spawn', { map: mapLevel, sub: subMap, name: bossName }, mapLevel, subMap);
  res.json({ ok: true, message: `${bossName} Map ${mapLevel}-${subMap}'de spawnlandı ve push gönderildi!` });
}));

router.post('/admiral-kill', asyncHandler(async (req, res) => {
  const mapLevel = parseInt(req.body.mapLevel) || 1;
  await pool.query('UPDATE npc3_kill_counter SET is_spawned = FALSE, boss_current_hp = NULL, boss_max_hp = NULL, kill_count = 0 WHERE map_level = $1', [mapLevel]);
  await pool.query('DELETE FROM admiral_damage WHERE map_level = $1', [mapLevel]);
  await pool.query('DELETE FROM active_fights WHERE is_admiral = TRUE AND map_level = $1', [mapLevel]);
  res.json({ ok: true, message: `Map ${mapLevel} Amirali kaldırıldı ve sıfırlandı.` });
}));

// 11. PUSH BİLDİRİMLERİ
router.post('/test-push', asyncHandler(async (req, res) => {
  const { playerId, type, params } = req.body;
  if (!playerId || !type) {
    return res.status(400).json({ error: 'Missing playerId or type' });
  }
  const { sendPush } = require('../helpers/fcm');
  await sendPush(playerId, type, params || {});
  res.json({ ok: true, message: `Push '${type}' oyuncu #${playerId} cihazına gönderildi` });
}));

router.post('/push-all', asyncHandler(async (req, res) => {
  const { title, body, type, params } = req.body;
  if (!title || !body) {
    return res.status(400).json({ error: 'Başlık ve mesaj gerekli' });
  }
  const { sendPushToAllCustom } = require('../helpers/fcm');
  await sendPushToAllCustom(title, body, type || 'custom', params || {});
  res.json({ ok: true, message: `Push '${title}' tüm cihazlara gönderildi` });
}));

// 12. AKILLI BOT SİSTEMİ YÖNETİMİ
router.get('/bots-config', asyncHandler(async (req, res) => {
  const botCountsRes = await pool.query(`
    SELECT bot_map_level, COUNT(*) AS count
    FROM players
    WHERE COALESCE(is_bot, false) = true AND bot_map_level IS NOT NULL
    GROUP BY bot_map_level
    ORDER BY bot_map_level ASC
  `);
  const countsByMap = {};
  for (const r of botCountsRes.rows) {
    countsByMap[r.bot_map_level] = parseInt(r.count) || 0;
  }

  res.json({
    config: {
      enabled: !!BOT_CONFIG.enabled,
      admiralBotsEnabled: BOT_CONFIG.admiralBotsEnabled !== false,
      tiamatBotsEnabled: BOT_CONFIG.tiamatBotsEnabled !== false,
      activeMaps: Array.isArray(BOT_CONFIG.activeMaps) ? BOT_CONFIG.activeMaps : [],
      minAdmiralBotsPerMap: BOT_CONFIG.minAdmiralBotsPerMap || 3,
      maxAdmiralBotsPerMap: BOT_CONFIG.maxAdmiralBotsPerMap || 8,
      minTiamatBots: BOT_CONFIG.minTiamatBots || 5,
      maxTiamatBots: BOT_CONFIG.maxTiamatBots || 12,
      staggerJoinMinSec: BOT_CONFIG.staggerJoinMinSec ?? 4,
      staggerJoinMaxSec: BOT_CONFIG.staggerJoinMaxSec ?? 35,
      respawnCooldownMinSec: BOT_CONFIG.respawnCooldownMinSec ?? 20,
      respawnCooldownMaxSec: BOT_CONFIG.respawnCooldownMaxSec ?? 45,
      repairRatePercentPerSec: BOT_CONFIG.repairRatePercentPerSec ?? 4,
      rejoinMinHpPercent: BOT_CONFIG.rejoinMinHpPercent ?? 100,
      retreatHpPercent: BOT_CONFIG.retreatHpPercent ?? 0
    },
    status: {
      admirals: getAdmiralBotStatus(),
      tiamat: getTiamatBotStatus(),
      dbBotsByMap: countsByMap
    }
  });
}));

router.post('/bots-config', asyncHandler(async (req, res) => {
  const updated = BOT_CONFIG.saveBotSettings(req.body || {});

  // Eğer botlar tamamen kapatıldıysa veya Tiamat/Amiral botları kapatıldıysa sahadaki botların aktif görünümünü temizle
  if (!updated.enabled || updated.admiralBotsEnabled === false) {
    resetAdmiralBotRuntimeState();
    await pool.query(
      `UPDATE admiral_damage SET current_hp = 0
       WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`
    ).catch(() => {});
  }
  if (!updated.enabled || updated.tiamatBotsEnabled === false) {
    resetTiamatBotRuntimeState();
    await pool.query(
      `UPDATE tiamat_damage SET current_hp = 0
       WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`
    ).catch(() => {});
  }

  await pool.query(
    'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
    [req.player.id, 'admin_bot_config', JSON.stringify(req.body || {}), req.ip]
  );

  res.json({
    ok: true,
    message: 'Akıllı bot ayarları kaydedildi ve anında devreye alındı!',
    config: updated,
    status: {
      admirals: getAdmiralBotStatus(),
      tiamat: getTiamatBotStatus()
    }
  });
}));

router.post('/bots-reset', asyncHandler(async (req, res) => {
  resetAdmiralBotRuntimeState();
  resetTiamatBotRuntimeState();
  await pool.query(
    `UPDATE admiral_damage SET current_hp = 0
     WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`
  ).catch(() => {});
  await pool.query(
    `UPDATE tiamat_damage SET current_hp = 0
     WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`
  ).catch(() => {});

  res.json({
    ok: true,
    message: 'Sahadaki tüm botlar geri çekildi; aktif kurallara göre kademeli olarak yeniden katılacaklar.'
  });
}));

module.exports = router;
