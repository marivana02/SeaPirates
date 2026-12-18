const os = require('os');
try { os.setPriority(0, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch (_) {}
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { ensureCert } = require('./helpers/cert');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes   = require('./routes/auth');
const playerRoutes = require('./routes/player');
const combatRoutes = require('./routes/combat');
const shopRoutes = require('./routes/shop');
const equipmentRoutes = require('./routes/equipment');
const shipsRoutes = require('./routes/ships');
const auctionRoutes = require('./routes/auction');
const mapRoutes = require('./routes/maps');
const questsRoutes = require('./routes/quests');
const eventRoutes = require('./routes/events');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');
const vipRoutes = require('./routes/vip');
const starterRoutes = require('./routes/starter');
const clientLogRoutes = require('./routes/clientLog');
const chatRoutes = require('./routes/chat');
const winterRoutes = require('./routes/winterEvent');
const guildRoutes = require('./routes/guild');
const logbookRoutes = require('./routes/logbook');
const sunMapRoutes = require('./routes/sunMap');
const mojoRoutes = require('./routes/mojo');
const bonusMapRoutes = require('./routes/bonusMap');
const billingRoutes = require('./routes/billing');
const { ensureWinterSchema, startWinterAdmiralLoop } = require('./helpers/winterEvent');
const { ensureCalypsoSchema, startCalypsoAdmiralLoop } = require('./helpers/calypsoEvent');
const { ensureGuildSchema } = require('./helpers/guild');
const { ensureLogbookSchema } = require('./helpers/logbook');
const { ensureDecksSchema } = require('./helpers/decks');
const { ensureSunMapSchema, isSunMapEnabled } = require('./helpers/sunMap');
const { ensureMojoSchema, isMojoBonusEnabled } = require('./helpers/mojo');
const { ensureBillingSchema } = require('./helpers/googlePlayBilling');
const pool = require('./config/db');
const { initSocketIO } = require('./helpers/socket');
const { startBotTicks } = require('./bots/botAdmirals');
const { startTiamatBotTicks } = require('./bots/botTiamat');
const { sendPushToAll } = require('./helpers/fcm');

// Yakalanmayan promise hatalarını logla (server çökmesin)
process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err);
  // Give logger time to flush, then exit
  setTimeout(() => process.exit(1), 1000);
});

const app = express();

app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'", "https://static.cloudflareinsights.com", "https://cloudflareinsights.com"],
      scriptSrc: ["'self'", "'unsafe-inline'", "blob:", "https://static.cloudflareinsights.com"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "http:"],
      upgradeInsecureRequests: null,
    }
  },
  crossOriginOpenerPolicy: false,
  originAgentCluster: false,
  strictTransportSecurity: false,
}));
const BASE_CORS_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'https://www.seapirates.site',
  'https://seapirates.site'
];
const envCorsOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean)
  : [];
const allowedCorsOrigins = Array.from(new Set([...BASE_CORS_ORIGINS, ...envCorsOrigins]));

app.use(cors({
  origin: (origin, callback) => {
    // Mobil WebView / native isteklerde origin boş olabilir veya izinli listede olmalı
    if (!origin || allowedCorsOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Device-Id'],
  credentials: true
}));

// CSRF koruması: state değiştiren POST isteklerinde X-Requested-With zorunlu (400 = global 401/403 override'ı tetiklemez)
app.use('/api', (req, res, next) => {
  const p = req.originalUrl || req.url || '';
  if (req.method === 'POST' && !p.startsWith('/api/auth/') && !p.startsWith('/api/client/')) {
    if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      return res.status(400).json({ error: 'CSRF protection: missing X-Requested-With header' });
    }
  }
  next();
});
app.use(express.json({ limit: '1mb' }));

// Güvenlik: frontend altındaki build/Android/gizli dosyaların ve KAPALI özellik sayfalarının sunulmasını engelle
app.use(async (req, res, next) => {
  let p = '';
  try {
    p = decodeURIComponent(req.path || '').toLowerCase();
  } catch (_) {
    return res.status(400).end();
  }
  if (
    /^\/(android|native|node_modules|scripts|www)(\/|$)/.test(p) ||
    /^\/(package(-lock)?\.json|capacitor\.config\.json|google-services\.json)$/.test(p) ||
    /\/\.[^/]+/.test(p) ||
    /\.(jks|keystore|gradle|env|pem|key|sql|bak|apk|aab|log)$/i.test(p)
  ) {
    return res.status(404).end();
  }
  // Kapalı özelliklerin HTML/JS dosyalarına doğrudan URL veya DevTools ile erişimi engelle
  if (p === '/mojo.html' || p === '/bonus-map.html' || p === '/js/bonus-map.js') {
    const on = await isMojoBonusEnabled(pool).catch(() => false);
    if (!on) {
      return p.endsWith('.html') ? res.redirect(302, '/home.html') : res.status(404).end();
    }
  }
  if (p === '/sun-map.html' || p === '/js/sun-map.js') {
    const on = await isSunMapEnabled(pool).catch(() => false);
    if (!on) {
      return p.endsWith('.html') ? res.redirect(302, '/map.html') : res.status(404).end();
    }
  }
  next();
});

app.use(express.static(path.join(__dirname, '../frontend'), {
  dotfiles: 'deny',
  maxAge: 0,
  etag: true,
  setHeaders: (res, path) => {
    if (/\.(png|jpg|jpeg|gif|svg|ico|webp|woff2?|ttf|eot)$/i.test(path)) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    } else if (/\.(js|css)$/i.test(path)) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    }
  }
}));

const { standardRateLimiter, createApiRateLimiter } = require('./middleware/rateLimiter');

// Rate limit only non-combat routes (combat needs fast requests)
app.use('/api/auth', standardRateLimiter, authRoutes);
app.use('/api/player', standardRateLimiter, playerRoutes);
app.use('/api/shop', standardRateLimiter, shopRoutes);
app.use('/api/equipment', standardRateLimiter, equipmentRoutes);
app.use('/api/ships', standardRateLimiter, shipsRoutes);
app.use('/api/auction', standardRateLimiter, auctionRoutes);
app.use('/api/maps', standardRateLimiter, mapRoutes);
app.use('/api/quests', standardRateLimiter, questsRoutes);
app.use('/api/events', standardRateLimiter, eventRoutes);
app.use('/api/notifications', standardRateLimiter, notificationRoutes);
app.use('/api/admin', standardRateLimiter, adminRoutes);
app.use('/api/vip', standardRateLimiter, vipRoutes);
app.use('/api/starter', standardRateLimiter, starterRoutes);
app.use('/api/chat', standardRateLimiter, chatRoutes);
app.use('/api/winter', standardRateLimiter, winterRoutes);
app.use('/api/guild', standardRateLimiter, guildRoutes);
app.use('/api/logbook', standardRateLimiter, logbookRoutes);
app.use('/api/sun-map', standardRateLimiter, sunMapRoutes);
app.use('/api/mojo', standardRateLimiter, mojoRoutes);
app.use('/api/billing', standardRateLimiter, billingRoutes);
app.use('/api/client', clientLogRoutes);

// Combat routes - lightweight rate limiter (frequent but capped)
const combatLimiter = createApiRateLimiter(120, 60000, 'combat'); // 120 req/min
app.use('/api/combat', combatLimiter, combatRoutes);
app.use('/api/bonus-map', createApiRateLimiter(240, 60000, 'bonus_map'), bonusMapRoutes);

// Global error handler (must be last)
app.use(errorHandler);

app.get('/', (req, res) => {
  res.json({ message: 'SeaPirates API çalışıyor!' });
});

const PORT = process.env.PORT || 3000;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

(async () => {
  const certDir = path.join(__dirname, 'certs');
  if (!fs.existsSync(certDir)) fs.mkdirSync(certDir, { recursive: true });

  // Startup migration (DDL ve NPC altın dengesi sunucu başlarken otomatik güncellenir)
  try {
    await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS last_inactive_reminder TIMESTAMP');
    await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS auto_farm_date DATE');
    await pool.query('ALTER TABLE players ADD COLUMN IF NOT EXISTS auto_farm_used_sec INTEGER NOT NULL DEFAULT 0');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY,
        channel VARCHAR(24) NOT NULL DEFAULT 'global',
        player_id INTEGER NOT NULL,
        username VARCHAR(64) NOT NULL,
        is_admin BOOLEAN NOT NULL DEFAULT FALSE,
        rank_badge INTEGER DEFAULT 13,
        message VARCHAR(260) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_chat_messages_channel_id ON chat_messages (channel, id DESC)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_players_banned_devices ON players USING GIN (banned_devices)');
    await ensureWinterSchema(pool);
    await ensureCalypsoSchema(pool);
    await ensureGuildSchema(pool);
    await ensureLogbookSchema(pool);
    await ensureDecksSchema(pool);
    await ensureSunMapSchema(pool);
    await ensureMojoSchema(pool);
    await ensureBillingSchema(pool);
    const npcGoldUpdates = [
      [1, 1, 450], [1, 2, 950], [1, 3, 1900],
      [2, 1, 950], [2, 2, 1900], [2, 3, 3800],
      [3, 1, 1850], [3, 2, 3700], [3, 3, 7200],
      [4, 1, 2900], [4, 2, 5800],
      [5, 1, 4300], [5, 2, 8600],
      [6, 1, 6400], [6, 2, 11800],
      [7, 1, 8900], [7, 2, 17800],
      [8, 1, 12500], [8, 2, 23000],
      [9, 1, 16000], [9, 2, 30000],
      [10, 1, 21500], [10, 2, 39000]
    ];
    for (const [mLvl, tier, gold] of npcGoldUpdates) {
      await pool.query('UPDATE npcs SET gold = $1 WHERE map_level = $2 AND npc_tier = $3 AND gold != $1', [gold, mLvl, tier]);
    }
    console.log('[MIGRATION] Startup DB & NPC gold sync OK');
  } catch (e) {
    console.error('[MIGRATION] error:', e.message);
  }

  const servers = [];

  // Arka plan işleri (botlar + cron) — hangi sunucu açık olursa olsun BİR KEZ başlar.
  // (Eskiden sadece HTTP listen callback'indeydi; DISABLE_HTTP=true iken hiç çalışmıyordu.)
  let backgroundStarted = false;
  const startBackgroundJobs = () => {
    if (backgroundStarted) return;
    backgroundStarted = true;
    startBotTicks();
    startTiamatBotTicks();
    startWinterAdmiralLoop(pool);
    startCalypsoAdmiralLoop(pool);

    // Her saat başı uzun süre girmeyen oyunculara bildirim (günde 1 kez)
    setInterval(async () => {
      try {
        const { sendPush } = require('./helpers/fcm');
        const res = await pool.query(
          `SELECT DISTINCT p.id FROM players p
           JOIN fcm_tokens ft ON ft.player_id = p.id
           WHERE p.last_seen IS NOT NULL
             AND p.last_seen < NOW() - INTERVAL '24 hours'
             AND p.last_seen > NOW() - INTERVAL '72 hours'
             AND (p.last_inactive_reminder IS NULL
                  OR p.last_inactive_reminder < NOW() - INTERVAL '24 hours')`
        );
        for (const row of res.rows) {
          sendPush(row.id, 'inactive_reminder', {});
          await pool.query('UPDATE players SET last_inactive_reminder = NOW() WHERE id = $1', [row.id]);
        }
      } catch (e) {
        console.error('[CRON] inactive reminder error:', e.message);
      }
    }, 60 * 60 * 1000);
  };

  // HTTP sunucu (APK için) — development'ta her zaman, production'da disable
  const enableHttp = process.env.DISABLE_HTTP !== 'true';
  if (enableHttp) {
    const httpServer = http.createServer(app);
    httpServer.keepAliveTimeout = 65000;
    httpServer.headersTimeout = 66000;
    httpServer.on('connection', (sock) => { try { sock.setNoDelay(true); } catch (_) {} });
    initSocketIO(httpServer);
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`HTTP sunucu ${PORT} portunda çalışıyor`);
      startBackgroundJobs();
    });
    servers.push(httpServer);
  } else {
    console.log('HTTP sunucu devre dışı (DISABLE_HTTP=true)');
  }

  // HTTPS sunucu (tarayıcı & Cloudflare Origin için) — sertifika varsa çalışır
  if (await ensureCert(certDir)) {
    const httpsOpts = {
      key: fs.readFileSync(path.join(certDir, 'key.pem')),
      cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
      minVersion: 'TLSv1.2',
      handshakeTimeout: 15000
    };
    const httpsServer = https.createServer(httpsOpts, app);
    // Cloudflare Edge PoP bağlantı havuzuyla uyumlu keep-alive (Error 525 önleme) + düşük ping için TCP_NODELAY
    httpsServer.keepAliveTimeout = 65000;
    httpsServer.headersTimeout = 66000;
    httpsServer.on('connection', (sock) => { try { sock.setNoDelay(true); } catch (_) {} });
    initSocketIO(httpsServer);
    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      console.log(`HTTPS sunucu ${HTTPS_PORT} portunda çalışıyor`);
      startBackgroundJobs();
    });
    servers.push(httpsServer);
  }
  if (servers.length === 0) {
    console.error('UYARI: Ne HTTP ne HTTPS sunucusu başlatılabildi (DISABLE_HTTP=true ve sertifika yok).');
  }
  const shutdown = async (signal) => {
    console.log(`\n${signal} alındı, sunucu kapatılıyor...`);
    servers.forEach(s => s.close());
    pool.end().then(() => {
      console.log('PostgreSQL bağlantısı kapatıldı.');
      process.exit(0);
    });
    setTimeout(() => {
      console.error('Zaman aşımı, zorla kapatılıyor...');
      process.exit(1);
    }, 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
})();
