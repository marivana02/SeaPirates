const jwt = require('jsonwebtoken');
const pool = require('../config/db');

let io = null;

function initSocketIO(server) {
  if (io) {
    io.attach(server);
    return io;
  }
  const { Server } = require('socket.io');
  const baseCors = [
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'ionic://localhost',
    'https://www.seapirates.site',
    'https://seapirates.site'
  ];
  const envCors = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean) : [];
  const allowedCors = Array.from(new Set([...baseCors, ...envCors]));
  io = new Server(server, {
    cors: {
      origin: allowedCors,
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.playerId = decoded.id;
      socket.username = decoded.username || decoded.displayName || 'Unknown';
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  // Periyodik temizlik: 5 dakikadır ping atmayanları offline yap
  setInterval(async () => {
    try {
      await pool.query(
        "UPDATE players SET is_online = false, last_seen = NOW() WHERE is_online = true AND (last_seen IS NULL OR EXTRACT(EPOCH FROM (NOW() - last_seen)) > 300)"
      );
    } catch (e) { /* silent */ }
  }, 60000);

  const VALID_CHAT_CHANNELS = new Set(['global', 'tr', 'en']);
  const chatCooldownMap = new Map();
  const onlinePlayers = new Map(); // playerId -> Set<socketId>

  function emitOnlineCount() {
    if (!io) return;
    io.emit('chat:online', { count: Math.max(1, onlinePlayers.size) });
  }

  io.on('connection', async (socket) => {
    const pid = socket.playerId;
    if (pid) {
      if (!onlinePlayers.has(pid)) onlinePlayers.set(pid, new Set());
      onlinePlayers.get(pid).add(socket.id);
      socket.join(`player:${pid}`);
      try {
        const pr = await pool.query(
          'SELECT username, display_name, is_admin, is_banned FROM players WHERE id = $1',
          [pid]
        );
        if (pr.rows.length > 0) {
          socket.displayName = pr.rows[0].display_name || pr.rows[0].username;
          socket.isAdmin = !!pr.rows[0].is_admin;
          socket.isBanned = !!pr.rows[0].is_banned;
        }
      } catch (_) {}
      emitOnlineCount();
    }

    socket.on('join:boss', (mapLevel) => {
      const room = `boss:${mapLevel}`;
      socket.join(room);
    });

    socket.on('leave:boss', (mapLevel) => {
      const room = `boss:${mapLevel}`;
      socket.leave(room);
    });

    // Seafight tarzı canlı sohbet kanalına katıl ve son 50 mesajı al
    socket.on('chat:join', async (rawChannel) => {
      const ch = VALID_CHAT_CHANNELS.has(String(rawChannel || '').toLowerCase())
        ? String(rawChannel).toLowerCase()
        : 'global';
      if (socket.activeChatChannel && socket.activeChatChannel !== ch) {
        socket.leave(`chat:${socket.activeChatChannel}`);
      }
      socket.activeChatChannel = ch;
      socket.join(`chat:${ch}`);
      try {
        const hist = await pool.query(
          `SELECT id, channel, player_id, username, is_admin, rank_badge, message, created_at
           FROM chat_messages
           WHERE channel = $1
           ORDER BY id DESC
           LIMIT 50`,
          [ch]
        );
        socket.emit('chat:history', {
          channel: ch,
          online: Math.max(1, onlinePlayers.size),
          messages: hist.rows.reverse().map(r => ({
            id: r.id,
            channel: r.channel,
            playerId: r.player_id,
            username: r.username,
            isAdmin: !!r.is_admin,
            rankBadge: r.rank_badge || 13,
            message: r.message,
            createdAt: r.created_at
          }))
        });
      } catch (e) {
        console.error('[CHAT] socket history err:', e.message);
      }
    });

    // Canlı mesaj gönderimi + Seafight /w <ID> <mesaj> fısıltı desteği
    socket.on('chat:send', async (data) => {
      if (!pid || socket.isBanned) return;
      const now = Date.now();
      if (now - (chatCooldownMap.get(pid) || 0) < 1200) {
        socket.emit('chat:error', { error: 'rate_limit' });
        return;
      }
      chatCooldownMap.set(pid, now);

      const ch = VALID_CHAT_CHANNELS.has(String(data?.channel || '').toLowerCase())
        ? String(data.channel).toLowerCase()
        : (socket.activeChatChannel || 'global');
      const text = String(data?.message || '')
        .replace(/[\x00-\x1F\x7F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      if (!text) return;

      const nick = socket.displayName || socket.username || 'Pirate';

      // Seafight fısıltı komutu: /w <ID> <mesaj>
      const whisperMatch = text.match(/^\/w\s+#?(\d+)\s+(.+)$/i);
      if (whisperMatch) {
        const targetId = parseInt(whisperMatch[1], 10);
        const wText = whisperMatch[2].trim();
        if (!targetId || !wText) return;
        let targetName = `#${targetId}`;
        try {
          const tr = await pool.query('SELECT display_name, username FROM players WHERE id = $1', [targetId]);
          if (tr.rows.length > 0) targetName = tr.rows[0].display_name || tr.rows[0].username;
        } catch (_) {}

        const wPayload = {
          id: Date.now(),
          channel: ch,
          isWhisper: true,
          playerId: pid,
          username: nick,
          targetId,
          targetName,
          isAdmin: !!socket.isAdmin,
          message: wText,
          createdAt: new Date().toISOString()
        };
        io.to(`player:${targetId}`).emit('chat:msg', wPayload);
        if (targetId !== pid) {
          socket.emit('chat:msg', wPayload);
        }
        return;
      }

      try {
        const ins = await pool.query(
          `INSERT INTO chat_messages (channel, player_id, username, is_admin, rank_badge, message)
           VALUES ($1, $2, $3, $4, 13, $5)
           RETURNING id, created_at`,
          [ch, pid, nick, !!socket.isAdmin, text]
        );
        const payload = {
          id: ins.rows[0].id,
          channel: ch,
          playerId: pid,
          username: nick,
          isAdmin: !!socket.isAdmin,
          rankBadge: 13,
          message: text,
          createdAt: ins.rows[0].created_at
        };
        io.to(`chat:${ch}`).emit('chat:msg', payload);

        // Kanal başına en son 200 mesajı tut (veritabanı şişmesin)
        if (ins.rows[0].id % 25 === 0) {
          pool.query(
            `DELETE FROM chat_messages WHERE channel = $1 AND id NOT IN (
               SELECT id FROM chat_messages WHERE channel = $1 ORDER BY id DESC LIMIT 200
             )`,
            [ch]
          ).catch(() => {});
        }
      } catch (e) {
        console.error('[CHAT] socket send err:', e.message);
      }
    });

    socket.on('disconnect', async () => {
      const playerId = socket.playerId;
      if (playerId && onlinePlayers.has(playerId)) {
        const set = onlinePlayers.get(playerId);
        set.delete(socket.id);
        if (set.size === 0) onlinePlayers.delete(playerId);
        emitOnlineCount();
      }
      console.log(`[Socket] Oyuncu ayrıldı: ${socket.username} (${playerId})`);
      if (playerId) {
        try {
          await pool.query(
            'UPDATE players SET is_online = false, last_seen = NOW() WHERE id = $1',
            [playerId]
          );
        } catch (e) { /* silent */ }
      }
    });
  });

  return io;
}

function getIO() {
  if (!io) {
    throw new Error('Socket.IO not initialized');
  }
  return io;
}

function broadcastBossHp(mapLevel, data) {
  if (!io) return;
  io.to(`boss:${mapLevel}`).emit('boss:hpUpdate', data);
}

module.exports = { initSocketIO, getIO, broadcastBossHp };
