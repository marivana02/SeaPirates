const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const DUMMY_HASH = bcrypt.hashSync('dummy_timing_attack', 10);
const response = require('../helpers/response');
const { validate, VALIDATORS } = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const authMiddleware = require('../middleware/auth');
const { 
  loginRateLimiter, 
  recordFailedLogin, 
  recordSuccessfulLogin, 
  registerRateLimiter 
} = require('../middleware/rateLimiter');

async function logAction(playerId, action, details = {}, ip = null) {
  try {
    await pool.query(
      'INSERT INTO action_logs (player_id, action_type, details, ip) VALUES ($1, $2, $3, $4)',
      [playerId, action, JSON.stringify(details), ip]
    );
  } catch (e) { /* silent */ }
}

const registerRules = {
  username: [
    (v) => VALIDATORS.username(v) || 'Username must be 5-12 characters (letters, numbers, underscore)'
  ],
  email: [
    (v) => VALIDATORS.email(v) || 'Invalid email format'
  ],
  password: [
    (v) => VALIDATORS.password(v) || 'Password must be 8-100 characters'
  ],
  deviceId: [
    (v) => {
      if (v === undefined || v === null) return true;
      return VALIDATORS.string(v, 128) || 'Invalid device ID';
    }
  ]
};

const loginRules = {
  username: [
    (v) => VALIDATORS.string(v) || 'Username is required'
  ],
  password: [
    (v) => VALIDATORS.password(v) || 'Invalid password'
  ]
};

router.post('/register', registerRateLimiter, validate(registerRules), asyncHandler(async (req, res) => {
  const { username, email, password, deviceId } = req.body;
  const deviceIdHeader = deviceId || req.headers['x-device-id'];

  if (deviceIdHeader) {
    const banned = await pool.query('SELECT 1 FROM players WHERE $1 = ANY(banned_devices) LIMIT 1', [deviceIdHeader]);
    if (banned.rows.length > 0) {
      return res.status(403).json({ error: 'err_device_banned' });
    }
  }

  const exists = await pool.query(
    'SELECT id FROM players WHERE username = $1 OR email = $2',
    [username, email]
  );
  if (exists.rows.length > 0) {
    return response.badRequest(res, 'Username or email already in use');
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const client = await pool.connect();
  let player;
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO players 
        (username, display_name, email, password, gold, pearl, xp, level, elite_points, ship_level, hp, max_hp, device_id)
       VALUES ($1, $1, $2, $3, 10000, 100, 0, 1, 0, 0, 10000, 10000, $4)
       RETURNING id, username, display_name, email, gold, pearl, xp, level, elite_points, ship_level, hp, max_hp`,
      [username, email, hashedPassword, deviceIdHeader]
    );
    player = result.rows[0];

    // Starter Cannons: 10x 30-Pounder, fully equipped
    await client.query(
      `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped) VALUES ($1, 1, 10, 10)
       ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
      [player.id]
    );

    // Starter Ammo: 5000 Misket, 3000 Oyuk, 500 Patlayan
    await client.query(
      `INSERT INTO player_ammo (player_id, ammo_type, quantity) VALUES ($1, 1, 5000), ($1, 2, 3000), ($1, 3, 500)
       ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [player.id]
    );

    // Starter Planks: 5x Tahta Kiris, fully equipped
    await client.query(
      `INSERT INTO player_planks (player_id, plank_type, quantity, equipped) VALUES ($1, 'tahta', 5, 5)
       ON CONFLICT (player_id, plank_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
      [player.id]
    );

    // Starter Consumables: 100 Barut, 100 Zirh
    await client.query(
      `INSERT INTO player_items (player_id, item_type, quantity) VALUES ($1, 'barut', 100), ($1, 'zirh', 100)
       ON CONFLICT (player_id, item_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [player.id]
    );

    await client.query('COMMIT');
  } catch (regErr) {
    await client.query('ROLLBACK');
    throw regErr;
  } finally {
    client.release();
  }

  const token = jwt.sign(
    { id: player.id, username: player.username, isAdmin: !!player.is_admin, session_counter: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  logAction(player.id, 'register', { username }, req.ip);
  response.success(res, { token, player }, 201);
}));

router.post('/login', loginRateLimiter, validate(loginRules), asyncHandler(async (req, res) => {
  const { username, password, deviceId } = req.body;
  const deviceIdHeader = deviceId || req.headers['x-device-id'];
  const ip = req.ip;

  const result = await pool.query(
    `SELECT id, username, display_name, gold, pearl, xp, level, elite_points, ship_level,
            hp, max_hp, vip_until, is_admin, is_banned, ban_reason, banned_at, ban_expires_at,
            password, current_map_level, has_elite_ship, active_design, visual_ship_level, created_at,
            pvp_points, dmg_pve, dmg_pvp, kill_npc, kill_pvp, dmg_amiral
     FROM players WHERE username = $1`,
    [username]
  );

  // Timing attack önlemi: her zaman aynı sürede döner
  let player;
  if (result.rows.length > 0) {
    player = result.rows[0];
    if (!player.display_name) {
      await pool.query('UPDATE players SET display_name = username WHERE id = $1', [player.id]);
      player.display_name = player.username;
    }
  }

  // Ban kontrolü
  if (player && player.is_banned) {
    if (player.ban_expires_at && new Date(player.ban_expires_at) < new Date()) {
      await pool.query(
        'UPDATE players SET is_banned = false, ban_reason = NULL, banned_at = NULL, ban_expires_at = NULL WHERE id = $1',
        [player.id]
      );
      player.is_banned = false;
    } else {
      recordFailedLogin(ip);
      return res.status(403).json({
        error: 'err_account_banned',
        ban_reason: player.ban_reason,
        ban_expires_at: player.ban_expires_at,
        banned_at: player.banned_at
      });
    }
  }

  const validPassword = player ? await bcrypt.compare(password, player.password) : await bcrypt.compare(password, DUMMY_HASH);
  if (!player || !validPassword) {
    recordFailedLogin(ip);
    return response.badRequest(res, 'User not found or incorrect password');
  }

  recordSuccessfulLogin(ip);

  let session_counter = 0;
  try {
    await pool.query('UPDATE players SET session_counter = COALESCE(session_counter, 0) + 1 WHERE id = $1', [player.id]);
    const updatedPlayer = (await pool.query('SELECT session_counter FROM players WHERE id = $1', [player.id])).rows[0];
    if (updatedPlayer) session_counter = updatedPlayer.session_counter;
  } catch (_) { /* session_counter column may not exist yet */ }

  if (deviceIdHeader && player.device_id !== deviceIdHeader) {
    try {
      await pool.query('UPDATE players SET device_id = $1 WHERE id = $2', [deviceIdHeader, player.id]);
    } catch (_) { /* silent */ }
  }

  const token = jwt.sign(
    { id: player.id, username: player.username, isAdmin: !!player.is_admin, session_counter },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  logAction(player.id, 'login', {}, ip);
  const { password: _, device_id: _d, banned_devices: _bd, ...playerData } = player;
  response.success(res, { token, player: playerData });
}));

// Logout: session_counter artır, eski token'ları geçersiz yap
router.post('/logout', authMiddleware, asyncHandler(async (req, res) => {
  try {
    await pool.query('UPDATE players SET session_counter = COALESCE(session_counter, 0) + 1 WHERE id = $1', [req.player.id]);
    logAction(req.player.id, 'logout', {}, req.ip);
    response.success(res, { message: 'Logged out successfully' });
  } catch (err) {
    console.error('Logout error:', err);
    response.error(res, 'Server error', 500);
  }
}));

// Hesap silme: şifre doğrulaması ile tüm veriyi temizle
router.post('/delete-account', authMiddleware, asyncHandler(async (req, res) => {
  const playerId = req.player.id;
  const { password } = req.body;

  if (!password) {
    return response.badRequest(res, 'Password is required');
  }

  const pwRes = await pool.query('SELECT password FROM players WHERE id = $1', [playerId]);
  if (pwRes.rows.length === 0) {
    return response.badRequest(res, 'Account not found');
  }

  const valid = await bcrypt.compare(password, pwRes.rows[0].password);
  if (!valid) {
    return response.badRequest(res, 'Incorrect password');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM active_fights WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM fcm_tokens WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM player_cannons WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM player_ammo WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM player_items WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM player_planks WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM action_logs WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM admiral_damage WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM tiamat_damage WHERE player_id = $1', [playerId]);
    await client.query('DELETE FROM players WHERE id = $1', [playerId]);
    await client.query('COMMIT');
    logAction(playerId, 'delete_account', {}, req.ip);
    response.success(res, { message: 'Account deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Delete account error:', err);
    response.error(res, 'Server error during account deletion', 500);
  } finally {
    client.release();
  }
}));

module.exports = router;