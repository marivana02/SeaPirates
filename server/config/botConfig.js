const fs = require('fs');
const path = require('path');

const SETTINGS_FILE = path.join(__dirname, 'botSettings.json');

const BOT_CONFIG = {
  enabled: true,
  admiralBotsEnabled: true,
  tiamatBotsEnabled: true,
  activeMaps: [], // boş = tüm haritalar (1..10), doluysa sadece seçili haritalar
  maxAdmiralBotsPerMap: 8,   // Bir Amiral savaşına aynı anda katılabilecek maksimum bot sayısı
  minAdmiralBotsPerMap: 3,   // Bir Amiral savaşına kademeli katılacak minimum bot sayısı
  maxTiamatBots: 12,         // Tiamat savaşına aynı anda katılabilecek maksimum bot sayısı
  minTiamatBots: 5,          // Tiamat savaşına kademeli katılacak minimum bot sayısı
  staggerJoinMinSec: 4,      // Botların boss çıktıktan sonra savaşa kademeli katılma min gecikmesi (sn)
  staggerJoinMaxSec: 35,     // Botların boss çıktıktan sonra savaşa kademeli katılma max gecikmesi (sn)
  respawnCooldownMinSec: 20, // Batan botun tamire başlamadan önce bekleyeceği min süre (sn)
  respawnCooldownMaxSec: 45, // Batan botun tamire başlamadan önce bekleyeceği max süre (sn)
  repairRatePercentPerSec: 4,// Tamir hızı (saniyede % kaç HP dolduracağı -> %100 olunca tekrar girebilir)
  rejoinMinHpPercent: 100,   // Tekrar savaşa girmek için gereken minimum HP yüzdesi (%50 - %100)
  retreatHpPercent: 0,       // 0 = batana kadar savaşır, >0 ise bu HP yüzdesinin altına düşünce geri çekilip tamir olur
  testMode: true,
  statSimIntervalMs: 1800000,
  auctionBidIntervalMs: 600000,
  updatePercentPerCycle: 0.30,
  maxAuctionBidsPerCycle: 4,
  testAccountNames: [
    '[Test] Map1',
    '[Test] Map2',
    '[Test] Map3',
    '[Test] Map4',
    '[Test] Map5',
    '[Test] Map6',
    '[Test] Map7',
    '[Test] Map8',
    '[Test] Map9',
    '[Test] Map10'
  ]
};

function loadSavedBotSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.assign(BOT_CONFIG, parsed);
      }
    }
  } catch (e) {
    console.error('[BOT CONFIG] Ayar dosyası okunamadı:', e.message);
  }
}

function saveBotSettings(updates = {}) {
  const allowedKeys = [
    'enabled',
    'admiralBotsEnabled',
    'tiamatBotsEnabled',
    'activeMaps',
    'maxAdmiralBotsPerMap',
    'minAdmiralBotsPerMap',
    'maxTiamatBots',
    'minTiamatBots',
    'staggerJoinMinSec',
    'staggerJoinMaxSec',
    'respawnCooldownMinSec',
    'respawnCooldownMaxSec',
    'repairRatePercentPerSec',
    'rejoinMinHpPercent',
    'retreatHpPercent'
  ];

  for (const key of allowedKeys) {
    if (updates[key] !== undefined) {
      BOT_CONFIG[key] = updates[key];
    }
  }

  // Sayısal sınırları koru
  BOT_CONFIG.minAdmiralBotsPerMap = Math.max(1, Math.min(20, parseInt(BOT_CONFIG.minAdmiralBotsPerMap) || 3));
  BOT_CONFIG.maxAdmiralBotsPerMap = Math.max(BOT_CONFIG.minAdmiralBotsPerMap, Math.min(25, parseInt(BOT_CONFIG.maxAdmiralBotsPerMap) || 8));
  BOT_CONFIG.minTiamatBots = Math.max(1, Math.min(25, parseInt(BOT_CONFIG.minTiamatBots) || 5));
  BOT_CONFIG.maxTiamatBots = Math.max(BOT_CONFIG.minTiamatBots, Math.min(30, parseInt(BOT_CONFIG.maxTiamatBots) || 12));
  BOT_CONFIG.staggerJoinMinSec = Math.max(0, Math.min(120, parseInt(BOT_CONFIG.staggerJoinMinSec) || 4));
  BOT_CONFIG.staggerJoinMaxSec = Math.max(BOT_CONFIG.staggerJoinMinSec + 1, Math.min(300, parseInt(BOT_CONFIG.staggerJoinMaxSec) || 35));
  BOT_CONFIG.respawnCooldownMinSec = Math.max(5, Math.min(300, parseInt(BOT_CONFIG.respawnCooldownMinSec) || 20));
  BOT_CONFIG.respawnCooldownMaxSec = Math.max(BOT_CONFIG.respawnCooldownMinSec, Math.min(600, parseInt(BOT_CONFIG.respawnCooldownMaxSec) || 45));
  BOT_CONFIG.repairRatePercentPerSec = Math.max(1, Math.min(50, parseInt(BOT_CONFIG.repairRatePercentPerSec) || 4));
  BOT_CONFIG.rejoinMinHpPercent = Math.max(50, Math.min(100, parseInt(BOT_CONFIG.rejoinMinHpPercent) || 100));
  BOT_CONFIG.retreatHpPercent = Math.max(0, Math.min(40, parseInt(BOT_CONFIG.retreatHpPercent) || 0));

  if (!Array.isArray(BOT_CONFIG.activeMaps)) {
    BOT_CONFIG.activeMaps = [];
  } else {
    BOT_CONFIG.activeMaps = BOT_CONFIG.activeMaps
      .map(m => parseInt(m))
      .filter(m => m >= 1 && m <= 10);
  }

  try {
    const toSave = {};
    for (const k of allowedKeys) toSave[k] = BOT_CONFIG[k];
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(toSave, null, 2), 'utf8');
  } catch (e) {
    console.error('[BOT CONFIG] Ayar dosyası kaydedilemedi:', e.message);
  }

  return BOT_CONFIG;
}

loadSavedBotSettings();

BOT_CONFIG.saveBotSettings = saveBotSettings;
BOT_CONFIG.loadSavedBotSettings = loadSavedBotSettings;

module.exports = BOT_CONFIG;
