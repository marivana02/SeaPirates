const pool = require('../config/db');
const bcrypt = require('bcryptjs');
const { broadcastBossHp } = require('../helpers/socket');
const BOT_CONFIG = require('../config/botConfig');
const { calculateAllPlayerRanks } = require('../helpers/rank');
const { getPvPRank } = require('../helpers/pvpRank');

async function attachRanksToLeaderboard(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  try {
    const allRanks = await calculateAllPlayerRanks(pool);
    const rankMap = new Map();
    for (const r of allRanks) rankMap.set(r.id, r.rankBadge);
    return rows.map(r => {
      const pid = parseInt(r.player_id);
      const pvpInfo = getPvPRank(parseInt(r.pvp_points) || 0);
      return {
        ...r,
        rankBadge: rankMap.get(pid) || 13,
        pvpRankBadge: pvpInfo ? pvpInfo.badge : null
      };
    });
  } catch (e) {
    return rows;
  }
}

const BOT_NAMES = {
  1:  ['LoneWolf','Sapphire','Crimson','IronWill','SwiftWind','RedTide','Stormy','CopperBeard','SaltyDog','BraveHeart','GoldenHawk','SilverFox','DarkOmen','FirstMate','OldSalt'],
  2:  ['SailorBlue','NorthStar','Ironclad','WaveBreaker','SeaSerpent','CoralReef','DeepSix','Barnacle','Anchor','MastMaker','Rigger','Buccaneer','Privateer','Marooner','Freebooter'],
  3:  ['GhostRider','Phantom','Stormborn','Thunder','Lightning','StormSurge','Typhoon','Monsoon','Tornado','Whirlwind','GaleForce','Tempest','Squall','Cyclone','Zephyr'],
  4:  ['Knightfall','Reaper','Corsair','Huntsman','Ravager','Plunderer','Marauder','Raider','Pillager','Looter','Sacker','Despoiler','Forager','Vulture','Jackal'],
  5:  ['Shadowfax','Dragonsoul','Blackhawk','WhiteFalcon','RedTalon','IronEagle','StormCrow','ThunderBird','FireHawk','GoldenEagle','SilverHawk','DarkRaven','BlueJay','ScarletMacaw','BaldEagle'],
  6:  ['DeadEye','CaptainSparrow','Nighthawk','StormReaper','Bloodstorm','RedBeard','BlackPearl','SilverFish','GoldenAge','IronSide','CoastGuard','DeepWater','HighTide','LowTide','Riptide'],
  7:  ['ThunderLord','Stormweaver','DarkMagic','IronSword','ScorpionKing','Sidewinder','Cobra','Anaconda','Python','Boa','Rattler','Mamba','Asp','Serpent','Dragon'],
  8:  ['Praetorian','DemonHunter','Kingslayer','Vikingr','Bladestorm','Barbarian','Berserker','Warlock','Paladin','Crusader','Sentinel','Guardian','Champion','Warden','Templar'],
  9:  ['Immortal','Shadowalker','Darkness','Nightmare','Zealot','MadDog','WildHog','IronBoar','ThunderHorn','StormHoof','SilverStag','GoldenRam','DarkWolf','RedFox','MountainLion'],
  10: ['HighKing','Deathbringer','Copperhead','BlackArrow','Eternal','Warlord','Nemesis','IronReign','StormKing','FireLord','IceQueen','ShadowQueen','DarkEmperor','CrimsonKing','SilverPrince','GoldenEmpress','BronzeTitan','Obsidian','Ruby','Emerald']
};

const SHIP_HP = [10000, 25000, 36000, 48000, 62000, 78000, 96000, 116000, 138000, 162000, 190000];
const LEVEL_XP = [0, 0, 3000, 8000, 18000, 38000, 75000, 140000, 260000, 480000, 900000];
const DESIGNS = ['kristal_queen', 'seahawk'];

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function isMapActive(mapLevel) {
  if (!BOT_CONFIG.enabled || BOT_CONFIG.admiralBotsEnabled === false) return false;
  if (!Array.isArray(BOT_CONFIG.activeMaps) || BOT_CONFIG.activeMaps.length === 0) return true;
  return BOT_CONFIG.activeMaps.includes(Number(mapLevel));
}

const botHpState = new Map();
const mapActiveBotSet = new Map(); // mapLevel -> Set<botId>
const mapDesiredBotCap = new Map(); // mapLevel -> bu amiral spawn'ı için hedeflenen aktif bot sayısı
const mapBossSpawnTime = new Map(); // mapLevel -> bu amiralin ilk görüldüğü zaman
const admiralLastShotMs = new Map(); // mapLevel -> timestamp
const admiralLastTargetId = new Map(); // mapLevel -> playerId
const ADMIRAL_SHOT_INTERVAL_MS = 2500; // GDD 6.1 & 7.1: Amiral her 2.5sn'de bir rastgele başka birine ateş eder
const MAX_BOTS_PER_MAP = [0, 10, 10, 10, 10, 12, 12, 12, 14, 14, 16];
const botJoinState = new Map(); // botId -> timestamp (ms)
const botRecentAuctionBidders = new Set();

let lastAuctionBidClearTick = 0;

function getActivityFactor(realPlayerCount) {
  if (realPlayerCount === 0) return 1.0;
  if (realPlayerCount === 1) return 0.90;
  if (realPlayerCount === 2) return 0.80;
  if (realPlayerCount <= 5)  return 0.65;
  if (realPlayerCount <= 10) return 0.50;
  return 0.35;
}

let globalTick = 0;

function scheduleBotJoin(botId, immediateSlot = false) {
  const minSec = Math.max(0, parseInt(BOT_CONFIG.staggerJoinMinSec) || 4);
  const maxSec = Math.max(minSec + 1, parseInt(BOT_CONFIG.staggerJoinMaxSec) || 35);
  const delayMs = immediateSlot ? rand(500, 3500) : rand(minSec * 1000, maxSec * 1000);
  botJoinState.set(botId, Date.now() + delayMs);
}

function isBotJoined(botId) {
  const joinAt = botJoinState.get(botId);
  return joinAt !== undefined && Date.now() >= joinAt;
}

async function ensureTestAccounts() {
  if (!BOT_CONFIG.testMode) return;
  const client = await pool.connect();
  try {
    const hashedPassword = await bcrypt.hash('test_account_2026', 10);
    let created = 0;
    for (let mapLevel = 1; mapLevel <= 10; mapLevel++) {
      const nick = BOT_CONFIG.testAccountNames[mapLevel - 1];
      const shipLevel = Math.min(mapLevel, 10);
      const maxHp = SHIP_HP[shipLevel] || 10000;
      const gold = rand(100000, 300000);
      const pearl = rand(2000, 8000);
      const xp = LEVEL_XP[mapLevel] || 0;
      const dmgPve = rand(200000, mapLevel * 300000);
      const elitePoints = rand(10000, mapLevel * 20000);
      const pvpPoints = rand(10, mapLevel * 40);

      const result = await client.query(
        `INSERT INTO players (
          username, display_name, email, password,
          gold, pearl, xp, level,
          elite_points, ship_level, hp, max_hp,
          dmg_pve, has_elite_ship, is_bot, bot_map_level,
          current_map_level, pvp_points
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15,$16,$17)
        ON CONFLICT (username) DO NOTHING
        RETURNING id`,
        [
          nick, nick, `test_map${mapLevel}@test.bot`, hashedPassword,
          gold, pearl, xp, mapLevel,
          elitePoints, shipLevel, maxHp, maxHp,
          dmgPve, shipLevel >= 1, mapLevel, mapLevel,
          pvpPoints
        ]
      );
      if (result.rowCount > 0) created++;

      const botId = result.rows[0]?.id;
      if (!botId) continue;

      await client.query(
        `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
         VALUES ($1, 1, $2, $3)
         ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
        [botId, rand(8, 20), rand(5, 15)]
      );
      if (shipLevel >= 3) {
        await client.query(
          `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
           VALUES ($1, 2, $2, $3)
           ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
          [botId, rand(5, 15), rand(3, 10)]
        );
      }
      if (shipLevel >= 6) {
        await client.query(
          `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
           VALUES ($1, 3, $2, $3)
           ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
          [botId, rand(3, 10), rand(2, 8)]
        );
      }
      await client.query(
        `INSERT INTO player_ammo (player_id, ammo_type, quantity)
         VALUES ($1, 1, $2), ($1, 2, $3), ($1, 3, $4)
         ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [botId, rand(1000, 8000), rand(500, 5000), rand(200, 3000)]
      );
      await client.query(
        `INSERT INTO player_items (player_id, item_type, quantity)
         VALUES ($1, 'barut', $2), ($1, 'zirh', $3)
         ON CONFLICT (player_id, item_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [botId, rand(100, 800), rand(100, 800)]
      );
      await client.query(
        `INSERT INTO player_planks (player_id, plank_type, quantity, equipped)
         VALUES ($1, 'tahta', $2, $3)
         ON CONFLICT (player_id, plank_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
        [botId, rand(10, 50), rand(3, 15)]
      );
      console.log(`[TEST] Test hesap oluşturuldu: ${nick} (map ${mapLevel}, id=${botId})`);
    }
    console.log(`[TEST] ${created} yeni test hesabı oluşturuldu`);
  } catch (err) {
    console.error('[TEST] Test hesap oluşturma hatası:', err.message);
  } finally {
    client.release();
  }
}

async function ensureBotAccounts() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM tiamat_damage`);
    await client.query(`DELETE FROM admiral_damage WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE OR bot_map_level IS NOT NULL)`);
    await client.query(`DELETE FROM active_fights WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE OR bot_map_level IS NOT NULL)`);

    const hashedPassword = await bcrypt.hash('bot_admiral_2026', 10);
    let total = 0;
    let created = 0;
    let skipped = 0;

    for (let mapLevel = 1; mapLevel <= 10; mapLevel++) {
      if (!isMapActive(mapLevel)) continue;
      const names = BOT_NAMES[mapLevel];
      if (!names) continue;
      const maxCount = MAX_BOTS_PER_MAP[mapLevel] || 5;
      const chosenNames = names.slice(0, maxCount);
      total += chosenNames.length;

      for (let idx = 0; idx < chosenNames.length; idx++) {
        const nick = chosenNames[idx];
        const baseLevel = Math.max(0, mapLevel - 1);
        const minLvl = Math.max(0, baseLevel - 2);
        const maxLvl = Math.min(10, baseLevel + 2);
        const shipLevel = rand(minLvl, maxLvl);
        const maxHp = SHIP_HP[shipLevel] || 10000;
        const xp = LEVEL_XP[mapLevel] || 0;
        const gold = rand(50000, 500000);
        const pearl = rand(500, 5000);
        const elitePoints = rand(5000, mapLevel * 15000);
        const dmgPve = rand(100000, mapLevel * 200000);

        const designRoll = Math.random();
        const hasDesign = designRoll < 0.6;
        const activeDesign = hasDesign ? DESIGNS[designRoll < 0.3 ? 0 : 1] : null;

        const pvpPoints = rand(0, mapLevel * 30);

        const result = await client.query(
          `INSERT INTO players (
            username, display_name, email, password,
            gold, pearl, xp, level,
            elite_points, ship_level, hp, max_hp,
            dmg_pve, has_elite_ship, is_bot, bot_map_level,
            current_map_level, active_design, pvp_points
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15,$16,$17,$18)
          ON CONFLICT (username) DO NOTHING
          RETURNING id`,
          [
            nick, nick, `bot_map${mapLevel}_${idx}@bot.sea`, hashedPassword,
            gold, pearl, xp, mapLevel,
            elitePoints, shipLevel, maxHp, maxHp,
            dmgPve, shipLevel >= 1, mapLevel, mapLevel,
            activeDesign, pvpPoints
          ]
        );

        const isNew = result.rowCount > 0;
        if (isNew) created++;

        const botId = result.rows[0]?.id;
        if (!botId) { skipped++; continue; }

        if (activeDesign) {
          await client.query(
            `INSERT INTO player_designs (player_id, design_key)
             VALUES ($1, $2)
             ON CONFLICT (player_id, design_key) DO NOTHING`,
            [botId, activeDesign]
          );
        }

        const cannonQty = rand(5, 15);
        const cannonEq = Math.min(cannonQty, 10 + shipLevel * 2);
        await client.query(
          `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
           VALUES ($1, 1, $2, $3)
           ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
          [botId, cannonQty, cannonEq]
        );

        if (shipLevel >= 2) {
          await client.query(
            `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
             VALUES ($1, 2, $2, $3)
             ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
            [botId, rand(5, 12), rand(3, 10)]
          );
        }

        if (shipLevel >= 5) {
          await client.query(
            `INSERT INTO player_cannons (player_id, cannon_type, quantity, equipped)
             VALUES ($1, 3, $2, $3)
             ON CONFLICT (player_id, cannon_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
            [botId, rand(3, 10), rand(2, 8)]
          );
        }

        await client.query(
          `INSERT INTO player_ammo (player_id, ammo_type, quantity)
           VALUES ($1, 1, $2), ($1, 2, $3), ($1, 3, $4)
           ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
          [botId, rand(500, 5000), rand(200, 3000), rand(0, 1500)]
        );

        await client.query(
          `INSERT INTO player_items (player_id, item_type, quantity)
           VALUES ($1, 'barut', $2), ($1, 'zirh', $3)
           ON CONFLICT (player_id, item_type) DO UPDATE SET quantity = EXCLUDED.quantity`,
          [botId, rand(50, 500), rand(50, 500)]
        );

        await client.query(
          `INSERT INTO player_planks (player_id, plank_type, quantity, equipped)
           VALUES ($1, 'tahta', $2, $3)
           ON CONFLICT (player_id, plank_type) DO UPDATE SET quantity = EXCLUDED.quantity, equipped = EXCLUDED.equipped`,
          [botId, rand(5, 30), rand(2, 10)]
        );
      }
    }

    await client.query('COMMIT');
    const botCount = await pool.query("SELECT COUNT(*) as c FROM players WHERE is_bot = TRUE");
    console.log(`[BOT] ${total} bot accounts wanted, ${created} new created, ${total - created} already existed (total bot accounts: ${botCount.rows[0].c})`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[BOT] Error creating bot accounts:', err.message, err.stack ? err.stack.split('\n')[0] : '');
  } finally {
    client.release();
  }
}

async function simulateBotActivity() {
  if (!BOT_CONFIG.enabled) return;
  try {
    const activeMapsClause = BOT_CONFIG.activeMaps.length > 0
      ? `AND bot_map_level = ANY($1::int[])`
      : ``;
    const params = BOT_CONFIG.activeMaps.length > 0
      ? [BOT_CONFIG.activeMaps]
      : [];
    const whereClause = `WHERE is_bot = TRUE AND (bot_map_level IS NOT NULL)`;
    const mapsFilter = BOT_CONFIG.activeMaps.length > 0
      ? `AND bot_map_level = ANY($1::int[])`
      : ``;

    const botRes = await pool.query(
      `SELECT id, username, gold, pearl, xp, dmg_pve, pvp_points, elite_points, bot_map_level, level
       FROM players WHERE is_bot = TRUE AND bot_map_level IS NOT NULL ${mapsFilter}`,
      params
    );

    if (botRes.rows.length === 0) return;

    let updated = 0;
    for (const bot of botRes.rows) {
      if (Math.random() > BOT_CONFIG.updatePercentPerCycle) continue;
      const ml = bot.bot_map_level;
      const goldInc = rand(100, ml * 200);
      const pearlInc = rand(5, ml * 5);
      const xpInc = rand(50, ml * 100);
      const dmgInc = rand(500, ml * 1500);
      const epInc = rand(20, ml * 50);
      const pvpInc = Math.random() < 0.10 ? rand(1, 3) : 0;

      await pool.query(
        `UPDATE players SET
          gold = gold + $1, pearl = pearl + $2, xp = xp + $3,
          dmg_pve = dmg_pve + $4, elite_points = elite_points + $5,
          pvp_points = pvp_points + $6
         WHERE id = $7`,
        [goldInc, pearlInc, xpInc, dmgInc, epInc, pvpInc, bot.id]
      );
      updated++;

      if (bot.username.startsWith('[Test]')) {
        console.log(`[TEST] Stat güncelleme ${bot.username}: +${goldInc} altın, +${pearlInc} inci, +${xpInc} XP, +${dmgInc} PvE, +${epInc} EP (toplam: altın=${Number(bot.gold) + goldInc}, inci=${Number(bot.pearl) + pearlInc}, XP=${Number(bot.xp) + xpInc})`);
      }
    }

    if (updated > 0) {
      const testBots = botRes.rows.filter(b => b.username.startsWith('[Test]'));
      if (testBots.length > 0) console.log(`[BOT] ${updated}/${botRes.rows.length} bot istatistik güncellendi (${testBots.length} test hesabı dahil)`);
    }
  } catch (err) {
    console.error('[BOT] Stat güncelleme hatası:', err.message);
  }
}

const ITEM_WEIGHTS = {
  barut: 25,
  zirh: 25,
  gul3: 20,
  top2: 12,
  top3: 5,
  elit_kiris: 8,
  gemi1: 3,
  kristal_queen_design: 2
};

function pickWeightedAuctionItem(items) {
  const totalWeight = items.reduce((sum, i) => sum + (ITEM_WEIGHTS[i.item_type] || 5), 0);
  let roll = rand(1, totalWeight);
  for (const item of items) {
    roll -= ITEM_WEIGHTS[item.item_type] || 5;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

async function simulateAuctionBidding() {
  if (!BOT_CONFIG.enabled) return;
  try {
    const auctions = await pool.query(
      `SELECT id, item_type, current_price, starting_price, highest_bidder_id
       FROM auctions WHERE expires_at > NOW()`
    );
    if (auctions.rows.length === 0) return;

    const excludeIds = botRecentAuctionBidders.size > 0
      ? Array.from(botRecentAuctionBidders).slice(0, 50)
      : [];

    let eligibleBots;
    if (excludeIds.length > 0) {
      eligibleBots = await pool.query(
        `SELECT id, username, gold, bot_map_level FROM players
         WHERE is_bot = TRUE AND bot_map_level IS NOT NULL AND gold > 500
         AND id != ALL($1::int[])
         ORDER BY RANDOM() LIMIT $2`,
        [excludeIds, BOT_CONFIG.maxAuctionBidsPerCycle + 2]
      );
    } else {
      eligibleBots = await pool.query(
        `SELECT id, username, gold, bot_map_level FROM players
         WHERE is_bot = TRUE AND bot_map_level IS NOT NULL AND gold > 500
         ORDER BY RANDOM() LIMIT $1`,
        [BOT_CONFIG.maxAuctionBidsPerCycle + 2]
      );
    }

    if (eligibleBots.rows.length === 0) return;

    const selectedBots = eligibleBots.rows.sort(() => Math.random() - 0.5).slice(0, rand(2, BOT_CONFIG.maxAuctionBidsPerCycle));

    let totalBids = 0;
    for (const bot of selectedBots) {
      const item = pickWeightedAuctionItem(auctions.rows);
      if (!item) continue;

      const maxBid = Math.floor(bot.gold * 0.25);
      const increment = rand(1, Math.max(5, Math.floor(item.current_price * 0.15)));
      let bidAmount = item.current_price + increment;
      bidAmount = Math.min(bidAmount, maxBid);

      if (bidAmount <= item.current_price) continue;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const pLock = await client.query(
          'SELECT gold FROM players WHERE id = $1 FOR UPDATE', [bot.id]
        );
        if (!pLock.rows.length || pLock.rows[0].gold < bidAmount) {
          await client.query('ROLLBACK');
          continue;
        }

        const aLock = await client.query(
          'SELECT * FROM auctions WHERE id = $1 AND expires_at > NOW() FOR UPDATE', [item.id]
        );
        if (!aLock.rows.length) {
          await client.query('ROLLBACK');
          continue;
        }

        const auction = aLock.rows[0];
        const isOwner = auction.highest_bidder_id === bot.id;

        if (bidAmount > auction.current_price) {
          const cost = isOwner ? bidAmount - auction.current_price : bidAmount;
          await client.query('UPDATE players SET gold = gold - $1 WHERE id = $2', [cost, bot.id]);
          if (!isOwner && auction.highest_bidder_id) {
            const prevOwner = auction.highest_bidder_id;
            await client.query(
              'UPDATE players SET gold = gold + $1 WHERE id = $2',
              [auction.current_price, prevOwner]
            );
            if (prevOwner !== bot.id) {
              const isPrevBot = await pool.query('SELECT is_bot, username FROM players WHERE id = $1', [prevOwner]);
              if (isPrevBot.rows.length > 0 && isPrevBot.rows[0].is_bot) {
                console.log(`[BOT] ${bot.username} teklif geçildi: ${isPrevBot.rows[0].username} (${auction.current_price} altın iade)`);
              }
            }
          }
          await client.query(
            'UPDATE auctions SET current_price = $1, highest_bidder_id = $2 WHERE id = $3',
            [bidAmount, bot.id, item.id]
          );
          totalBids++;

          const isTest = bot.username.startsWith('[Test]');
          if (isTest || Math.random() < 0.10) {
            console.log(`${isTest ? '[TEST]' : '[BOT]'} ${bot.username} → ${item.item_type}: ${bidAmount} altın teklif (güncel fiyat: ${bidAmount})`);
          }
        }

        await client.query('COMMIT');
        botRecentAuctionBidders.add(bot.id);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
      } finally {
        client.release();
      }
    }

    const now = Date.now();
    if (now - lastAuctionBidClearTick > 3600000 || botRecentAuctionBidders.size > 60) {
      const prevSize = botRecentAuctionBidders.size;
      botRecentAuctionBidders.clear();
      lastAuctionBidClearTick = now;
      console.log(`[BOT] Açık artırma teklif rotasyonu temizlendi (${prevSize} kayıt → 0)`);
    }

    if (totalBids > 0) {
      console.log(`[BOT] ${totalBids} açık artırma teklifi verildi (${selectedBots.length} bot)`);
    }
  } catch (err) {
    console.error('[BOT] Açık artırma teklif hatası:', err.message);
  }
}

async function botTick() {
  try {
    globalTick++;

    const spawned = await pool.query(
      `SELECT map_level, boss_current_hp, boss_max_hp
       FROM npc3_kill_counter
       WHERE is_spawned = TRUE AND boss_current_hp > 0`
    );

    // Artık aktif olmayan haritaların bot durumlarını temizle ki yeni Amiral çıktığında sıfırdan başlasınlar
    const activeMapLevels = new Set(spawned.rows.map(r => parseInt(r.map_level)));
    for (const mLvl of [...mapActiveBotSet.keys()]) {
      if (!activeMapLevels.has(mLvl)) {
        const oldSet = mapActiveBotSet.get(mLvl);
        if (oldSet) {
          for (const bid of oldSet) {
            botHpState.delete(bid);
            botJoinState.delete(bid);
          }
        }
        mapActiveBotSet.delete(mLvl);
        mapDesiredBotCap.delete(mLvl);
        mapBossSpawnTime.delete(mLvl);
        admiralLastShotMs.delete(mLvl);
        admiralLastTargetId.delete(mLvl);
      }
    }

    for (const map of spawned.rows) {
      try {
        const mapLevel = parseInt(map.map_level);
        const bossHp = parseInt(map.boss_current_hp);
        if (!bossHp || bossHp <= 0) continue;

        const now = Date.now();
        const botsAllowedOnMap = isMapActive(mapLevel);
        const tickBotAttacks = [];

        if (botsAllowedOnMap) {
          const realCount = await pool.query(
            `SELECT COUNT(*) as c FROM players
             WHERE current_map_level = $1 AND (is_bot = FALSE OR is_bot IS NULL)`,
            [mapLevel]
          );
          const realPlayers = parseInt(realCount.rows[0].c);
          const factor = getActivityFactor(realPlayers);

          const botRows = await pool.query(
            `SELECT p.id, p.username, p.max_hp, p.ship_level, p.active_design,
                    COALESCE(
                      (SELECT ROUND(SUM(pc.equipped * c.reload_time_ms)::decimal / NULLIF(SUM(pc.equipped), 0))
                       FROM player_cannons pc
                       JOIN cannons c ON c.id = pc.cannon_type
                       WHERE pc.player_id = p.id AND pc.equipped > 0),
                      2500
                    ) as reload_ms,
                    COALESCE(
                      (SELECT SUM(pc.equipped * c.damage)
                       FROM player_cannons pc
                       JOIN cannons c ON c.id = pc.cannon_type
                       WHERE pc.player_id = p.id AND pc.equipped > 0),
                      1200
                    ) as cannon_dmg,
                    COALESCE(
                      (SELECT SUM(pc.equipped)
                       FROM player_cannons pc
                       WHERE pc.player_id = p.id AND pc.equipped > 0),
                      10
                    ) as cannon_count
             FROM players p
             WHERE p.bot_map_level = $1 AND p.is_bot = TRUE`,
            [mapLevel]
          );

          const minCfg = Math.max(1, parseInt(BOT_CONFIG.minAdmiralBotsPerMap) || 3);
          const maxCfg = Math.max(minCfg, parseInt(BOT_CONFIG.maxAdmiralBotsPerMap) || 8);

          if (!mapBossSpawnTime.has(mapLevel)) {
            mapBossSpawnTime.set(mapLevel, now);
            mapDesiredBotCap.set(mapLevel, Math.min(botRows.rows.length, rand(minCfg, maxCfg)));
            // Yeni Amiral doğduğunda bu haritadaki botların giriş zamanlarını kademeli olarak dağıt
            const shuffledBots = [...botRows.rows].sort(() => Math.random() - 0.5);
            shuffledBots.forEach((b, idx) => {
              // İlk 2 bot hızlı fark eder, diğerleri zamana yayılarak teker teker gelir
              scheduleBotJoin(b.id, idx < 2);
              botHpState.set(b.id, {
                currentHp: b.max_hp,
                maxHp: b.max_hp,
                nextAttackAtMs: now + rand(600, 3500),
                dead: false,
                retreating: false,
                cooldownUntilMs: 0
              });
            });
          } else {
            // Sonradan eklenen veya limiti değişen botları senkronize et
            const currentCap = mapDesiredBotCap.get(mapLevel) || maxCfg;
            if (currentCap > maxCfg) mapDesiredBotCap.set(mapLevel, maxCfg);
            if (currentCap < minCfg) mapDesiredBotCap.set(mapLevel, minCfg);

            for (const bot of botRows.rows) {
              if (!botJoinState.has(bot.id)) {
                scheduleBotJoin(bot.id, false);
              }
              if (!botHpState.has(bot.id)) {
                botHpState.set(bot.id, {
                  currentHp: bot.max_hp,
                  maxHp: bot.max_hp,
                  nextAttackAtMs: now + rand(600, 3500),
                  dead: false,
                  retreating: false,
                  cooldownUntilMs: 0
                });
              }
            }
          }

          const repairRatePct = Math.max(1, parseInt(BOT_CONFIG.repairRatePercentPerSec) || 4) / 100;
          const rejoinMinPct = Math.max(50, Math.min(100, parseInt(BOT_CONFIG.rejoinMinHpPercent) || 100)) / 100;
          const retreatPct = Math.max(0, Math.min(40, parseInt(BOT_CONFIG.retreatHpPercent) || 0)) / 100;

          // Ölü veya geri çekilmiş botları bekleme süresi (cooldown) bittikten sonra kenarda kademeli tamir et
          for (const bot of botRows.rows) {
            const s = botHpState.get(bot.id);
            if (!s) continue;
            if (s.dead || s.retreating) {
              if (now < (s.cooldownUntilMs || 0)) continue;
              const healAmount = Math.max(100, Math.floor(bot.max_hp * repairRatePct));
              s.currentHp = Math.min(bot.max_hp, (s.currentHp || 0) + healAmount);
              const requiredHp = Math.floor(bot.max_hp * rejoinMinPct);
              if (s.currentHp >= requiredHp) {
                // Tamir tamamlandı (%rejoinMinHpPercent ve üzeri); tam doluysa veya %90 şansla savaşa tekrar girmeye hazır
                if (s.currentHp >= bot.max_hp || Math.random() < 0.45) {
                  s.dead = false;
                  s.retreating = false;
                  s.nextAttackAtMs = now + rand(1200, 3200);
                  // Tekrar savaşa girerken de küçük bir kademeli gecikme koy
                  botJoinState.set(bot.id, now + rand(1500, 6000));
                }
              }
            }
          }

          const baseCap = mapDesiredBotCap.get(mapLevel) || maxCfg;
          const maxActive = Math.max(minCfg, Math.min(maxCfg, Math.round(baseCap * factor)));

          let activeSet = mapActiveBotSet.get(mapLevel);
          if (!activeSet) {
            activeSet = new Set();
            mapActiveBotSet.set(mapLevel, activeSet);
          }

          // Eğer admin panelden sayı sınırı düşürüldüyse fazlalık botları aktif savaştan çek
          if (activeSet.size > maxActive) {
            const toRemove = [...activeSet].slice(maxActive);
            for (const remId of toRemove) {
              activeSet.delete(remId);
              await pool.query('UPDATE admiral_damage SET current_hp = 0 WHERE map_level = $1 AND player_id = $2', [mapLevel, remId]).catch(() => {});
            }
          }

          for (const bid of [...activeSet]) {
            const s = botHpState.get(bid);
            if (!s || s.dead || s.retreating) activeSet.delete(bid);
          }

          // Her tick'te en fazla 1 yeni bot savaşa katılsın (hepsi birden aynı saniyede doluşmasın)
          if (activeSet.size < maxActive) {
            const candidates = botRows.rows
              .filter(b => isBotJoined(b.id) && !activeSet.has(b.id) && !(botHpState.get(b.id)?.dead) && !(botHpState.get(b.id)?.retreating))
              .sort(() => Math.random() - 0.5);
            if (candidates.length > 0) {
              activeSet.add(candidates[0].id);
            }
          }

          const attackingBots = botRows.rows.filter(b => activeSet.has(b.id));

          // 1) Kendi top dolum süresi (reload_ms) dolan aktif botlar tekil atışlarını yapar
          for (const bot of attackingBots) {
            try {
              const state = botHpState.get(bot.id);
              if (!state || state.dead || state.retreating) continue;

              // Akıllı taktiksel geri çekilme: Eğer retreatHpPercent > 0 ise ve botun canı çok azaldıysa savaştan çekilip tamir olsun
              if (retreatPct > 0 && state.currentHp > 0 && (state.currentHp / bot.max_hp) <= retreatPct && Math.random() < 0.5) {
                state.retreating = true;
                state.cooldownUntilMs = now + rand(4000, 9000);
                activeSet.delete(bot.id);
                await pool.query('UPDATE admiral_damage SET current_hp = 0 WHERE map_level = $1 AND player_id = $2', [mapLevel, bot.id]).catch(() => {});
                continue;
              }

              if (now < (state.nextAttackAtMs || 0)) continue;

              const reloadMs = Math.max(2000, parseInt(bot.reload_ms) || 2800);
              state.nextAttackAtMs = now + reloadMs + rand(-180, 320);

              const ammoId = bot.ship_level >= 5 ? 3 : 2;
              const ammoBonus = ammoId === 3 ? 50 : 20;
              const cannonDmg = parseInt(bot.cannon_dmg) || 1200;
              const cannonCount = parseInt(bot.cannon_count) || 10;
              let rawDmg = cannonDmg + (cannonCount * ammoBonus);
              if (ammoId === 3) rawDmg = Math.floor(rawDmg * 1.6);
              const useBarut = Math.random() < 0.65;
              if (useBarut) rawDmg = Math.floor(rawDmg * 1.10);
              const variance = 0.93 + (Math.random() * 0.14);
              const damage = Math.max(100, Math.round(rawDmg * variance));

              const txBot = await pool.connect();
              try {
                await txBot.query('BEGIN');
                await txBot.query(
                  `UPDATE npc3_kill_counter
                   SET boss_current_hp = GREATEST(0, boss_current_hp - $1)
                   WHERE map_level = $2 AND is_spawned = TRUE`,
                  [damage, mapLevel]
                );
                await txBot.query(
                  `INSERT INTO admiral_damage (map_level, player_id, username, ship_level, damage_dealt, current_hp, max_hp)
                   VALUES ($1,$2,$3,$4,$5,$6,$7)
                   ON CONFLICT (map_level, player_id) DO UPDATE SET
                     damage_dealt = admiral_damage.damage_dealt + $5,
                     current_hp = $6,
                     max_hp = $7,
                     ship_level = $4,
                     last_active = CURRENT_TIMESTAMP`,
                  [mapLevel, bot.id, bot.username, bot.ship_level, damage, state.currentHp, bot.max_hp]
                );
                await txBot.query('COMMIT');
              } catch (txErr) {
                await txBot.query('ROLLBACK');
                throw txErr;
              } finally {
                txBot.release();
              }

              tickBotAttacks.push({
                attackerId: bot.id,
                attackerName: bot.username,
                damage,
                ammoId,
                useBarut
              });
            } catch (e) {
              console.error(`[BOT] Bot ${bot.id} damage error map ${mapLevel}:`, e.message);
            }
          }
        } else {
          // Bu haritada botlar kapatıldıysa sahadaki aktif botları temizle
          const activeSet = mapActiveBotSet.get(mapLevel);
          if (activeSet && activeSet.size > 0) {
            activeSet.clear();
            await pool.query(
              `UPDATE admiral_damage SET current_hp = 0
               WHERE map_level = $1 AND player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`,
              [mapLevel]
            ).catch(() => {});
          }
        }

        // 2) Amiral kendi atış süresine göre (2.5sn) her atışta RASTGELE BAŞKA BİR hedefe saldırır (botlar kapalı olsa bile gerçek oyunculara ateş etmeye devam eder)
        let bossShot = null;
        const lastAdmShot = admiralLastShotMs.get(mapLevel) || 0;
        if (now - lastAdmShot >= ADMIRAL_SHOT_INTERVAL_MS) {
          admiralLastShotMs.set(mapLevel, now);
          const partRes = await pool.query(
            `SELECT ad.player_id, ad.username, ad.current_hp, ad.max_hp, COALESCE(p.is_bot, false) AS is_bot
             FROM admiral_damage ad
             LEFT JOIN players p ON p.id = ad.player_id
             WHERE ad.map_level = $1 AND ad.current_hp > 0`,
            [mapLevel]
          );
          if (partRes.rows.length > 0) {
            const prevTargetId = admiralLastTargetId.get(mapLevel);
            let poolTargets = partRes.rows;
            if (poolTargets.length > 1 && prevTargetId != null) {
              const others = poolTargets.filter(r => parseInt(r.player_id) !== prevTargetId);
              if (others.length > 0) poolTargets = others;
            }
            const chosen = poolTargets[Math.floor(Math.random() * poolTargets.length)];
            const chosenId = parseInt(chosen.player_id);
            admiralLastTargetId.set(mapLevel, chosenId);

            const bossDmgRes = await pool.query('SELECT damage FROM bosses WHERE map_level = $1 LIMIT 1', [mapLevel]);
            const baseBossDmg = parseInt(bossDmgRes.rows[0]?.damage) || (300 * mapLevel);
            const admDmg = Math.max(50, Math.round(baseBossDmg * (0.92 + Math.random() * 0.16)));

            const newTargetHp = Math.max(0, parseInt(chosen.current_hp) - admDmg);
            await pool.query(
              'UPDATE admiral_damage SET current_hp = $1 WHERE map_level = $2 AND player_id = $3',
              [newTargetHp, mapLevel, chosenId]
            );

            if (chosen.is_bot) {
              const bState = botHpState.get(chosenId);
              const activeSet = mapActiveBotSet.get(mapLevel);
              if (bState) {
                bState.currentHp = newTargetHp;
                if (newTargetHp <= 0) {
                  const cdMin = Math.max(5, parseInt(BOT_CONFIG.respawnCooldownMinSec) || 20);
                  const cdMax = Math.max(cdMin, parseInt(BOT_CONFIG.respawnCooldownMaxSec) || 45);
                  bState.dead = true;
                  bState.currentHp = 0;
                  bState.cooldownUntilMs = now + rand(cdMin * 1000, cdMax * 1000);
                  if (activeSet) activeSet.delete(chosenId);
                }
              }
            } else {
              await pool.query('UPDATE players SET hp = GREATEST(0, hp - $1) WHERE id = $2', [admDmg, chosenId]);
              await pool.query('UPDATE active_fights SET player_hp = GREATEST(0, player_hp - $1) WHERE player_id = $2', [admDmg, chosenId]);
            }

            bossShot = {
              targetHitId: chosenId,
              targetHitName: chosen.username,
              bossDamage: admDmg,
              targetNewHp: newTargetHp
            };
          }
        }

        if (tickBotAttacks.length > 0 || bossShot) {
          const lbRes = await pool.query(
            `SELECT a.player_id, a.username, a.ship_level, a.damage_dealt, a.current_hp, a.max_hp, p.active_design, p.visual_ship_level, p.pvp_points
             FROM admiral_damage a
             JOIN players p ON p.id = a.player_id
             WHERE a.map_level = $1 AND a.player_id > 0
             ORDER BY a.damage_dealt DESC LIMIT 30`,
            [mapLevel]
          );
          const lbWithRanks = await attachRanksToLeaderboard(lbRes.rows);
          const hpRes = await pool.query(
            `SELECT boss_current_hp FROM npc3_kill_counter WHERE map_level = $1`,
            [mapLevel]
          );
          const currentHp = hpRes.rows.length > 0 ? parseInt(hpRes.rows[0].boss_current_hp) : 0;
          broadcastBossHp(mapLevel, {
            bossHp: currentHp,
            bossMaxHp: parseInt(map.boss_max_hp),
            leaderboard: lbWithRanks,
            botAttacks: tickBotAttacks,
            bossShot
          });
        }

        const after = await pool.query(
          `SELECT boss_current_hp FROM npc3_kill_counter WHERE map_level = $1`,
          [mapLevel]
        );
        if (after.rows.length > 0 && after.rows[0].boss_current_hp !== null && parseInt(after.rows[0].boss_current_hp) <= 0) {
          const { distributeAdmiralRewards } = require('../helpers/combat');
          distributeAdmiralRewards(mapLevel)
            .then(() => console.log(`[BOT] Admiral killed on map ${mapLevel} — rewards distributed`))
            .catch(err => console.error(`[BOT] Reward error map ${mapLevel}:`, err.message));
        }
      } catch (e) {
        console.error(`[BOT] Map ${map.map_level} tick error:`, e.message);
      }
    }
  } catch (err) {
    console.error('[BOT] Tick error:', err.message);
  }
}

let tickInterval = null;
let statInterval = null;
let auctionInterval = null;

function startBotTicks() {
  console.log(`[BOT] Admiral boss tick döngüsü başlatılıyor (botlar enabled=${BOT_CONFIG.enabled})`);
  ensureBotAccounts().then(() => {
    if (BOT_CONFIG.testMode) {
      return ensureTestAccounts();
    }
  }).then(() => {
    console.log('[BOT] Admiral bot & boss atış sistemi başlatıldı (1sn tick / 2.5sn boss atışı)');
    if (tickInterval) clearInterval(tickInterval);
    tickInterval = setInterval(botTick, 1000);
    startSimulationIntervals();
  }).catch(err => {
    console.error('[BOT] ensureBotAccounts failed:', err.message);
  });
}

function getAdmiralBotStatus() {
  const byMap = {};
  for (let m = 1; m <= 10; m++) {
    const activeSet = mapActiveBotSet.get(m);
    byMap[m] = {
      activeCount: activeSet ? activeSet.size : 0,
      desiredCap: mapDesiredBotCap.get(m) || null,
      mapEnabled: isMapActive(m)
    };
  }
  let repairingCount = 0;
  let deadCount = 0;
  for (const [, st] of botHpState.entries()) {
    if (st.dead) deadCount++;
    else if (st.retreating) repairingCount++;
  }
  return { byMap, deadCount, repairingCount, totalTracked: botHpState.size };
}

function resetAdmiralBotRuntimeState() {
  for (const mLvl of [...mapActiveBotSet.keys()]) {
    const s = mapActiveBotSet.get(mLvl);
    if (s) s.clear();
  }
  mapDesiredBotCap.clear();
  mapBossSpawnTime.clear();
  botJoinState.clear();
}

function startSimulationIntervals() {
  const firstStatDelay = rand(300000, 600000);
  const firstAuctionDelay = rand(300000, 600000);

  setTimeout(() => {
    simulateBotActivity();
    statInterval = setInterval(simulateBotActivity, BOT_CONFIG.statSimIntervalMs);
    console.log(`[BOT] Stat güncelleme başlatıldı (her ${BOT_CONFIG.statSimIntervalMs / 60000} dk)`);
  }, firstStatDelay);

  setTimeout(() => {
    simulateAuctionBidding();
    auctionInterval = setInterval(simulateAuctionBidding, BOT_CONFIG.auctionBidIntervalMs);
    console.log(`[BOT] Açık artırma teklif sistemi başlatıldı (her ${BOT_CONFIG.auctionBidIntervalMs / 60000} dk)`);
  }, firstAuctionDelay);
}

function stopBotTicks() {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
  if (statInterval) {
    clearInterval(statInterval);
    statInterval = null;
  }
  if (auctionInterval) {
    clearInterval(auctionInterval);
    auctionInterval = null;
  }
  console.log('[BOT] Bot sistemi durduruldu');
}

module.exports = { startBotTicks, stopBotTicks, getAdmiralBotStatus, resetAdmiralBotRuntimeState };