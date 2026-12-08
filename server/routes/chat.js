const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const authMiddleware = require('../middleware/auth');
const { getIO } = require('../helpers/socket');

const VALID_CHANNELS = new Set(['global', 'tr', 'en']);
const lastChatAt = new Map();

function sanitizeChannel(ch) {
  const c = String(ch || 'global').toLowerCase().trim();
  return VALID_CHANNELS.has(c) ? c : 'global';
}

function sanitizeMessage(msg) {
  return String(msg || '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

// GET /api/chat/history?channel=global
router.get('/history', authMiddleware, async (req, res) => {
  try {
    const channel = sanitizeChannel(req.query.channel);
    const r = await pool.query(
      `SELECT id, channel, player_id, username, is_admin, rank_badge, message, created_at
       FROM chat_messages
       WHERE channel = $1
       ORDER BY id DESC
       LIMIT 50`,
      [channel]
    );
    const messages = r.rows.reverse().map(row => ({
      id: row.id,
      channel: row.channel,
      playerId: row.player_id,
      username: row.username,
      isAdmin: !!row.is_admin,
      rankBadge: row.rank_badge || 13,
      message: row.message,
      createdAt: row.created_at
    }));
    res.json({ channel, messages });
  } catch (err) {
    console.error('[CHAT] history err:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/chat/send (REST fallback)
router.post('/send', authMiddleware, async (req, res) => {
  try {
    const playerId = req.player.id;
    const now = Date.now();
    if (now - (lastChatAt.get(playerId) || 0) < 1200) {
      return res.status(429).json({ error: 'Slow down!' });
    }
    lastChatAt.set(playerId, now);

    const channel = sanitizeChannel(req.body?.channel);
    const message = sanitizeMessage(req.body?.message);
    if (!message) return res.status(400).json({ error: 'Empty message' });

    const pRes = await pool.query(
      'SELECT id, username, display_name, is_admin, is_banned FROM players WHERE id = $1',
      [playerId]
    );
    if (pRes.rows.length === 0) return res.status(404).json({ error: 'Player not found' });
    const p = pRes.rows[0];
    if (p.is_banned) return res.status(403).json({ error: 'Account banned' });

    const nick = p.display_name || p.username;
    const ins = await pool.query(
      `INSERT INTO chat_messages (channel, player_id, username, is_admin, rank_badge, message)
       VALUES ($1, $2, $3, $4, 13, $5)
       RETURNING id, created_at`,
      [channel, p.id, nick, !!p.is_admin, message]
    );

    const payload = {
      id: ins.rows[0].id,
      channel,
      playerId: p.id,
      username: nick,
      isAdmin: !!p.is_admin,
      rankBadge: 13,
      message,
      createdAt: ins.rows[0].created_at
    };

    try {
      getIO().to(`chat:${channel}`).emit('chat:msg', payload);
    } catch (_) {}

    res.json({ ok: true, msg: payload });
  } catch (err) {
    console.error('[CHAT] send err:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
