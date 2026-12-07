const pool = require('../config/db');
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

const BOT_MAP_LEVEL = 10;

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const botHpState = new Map();
const botJoinState = new Map(); // botId -> timestamp
let activeBotIds = null;
let desiredTiamatBotCap = null;
let lastTiamatShotMs = 0;
let lastTiamatTargetId = null;
let lastSeenSpawnGen = null;
const TIAMAT_SHOT_INTERVAL_MS = 2500; // Tiamat kendi atış süresine göre her 2.5sn'de bir rastgele başka birine saldırır

function isTiamatBotsActive() {
  if (!BOT_CONFIG.enabled || BOT_CONFIG.tiamatBotsEnabled === false) return false;
  if (Array.isArray(BOT_CONFIG.activeMaps) && BOT_CONFIG.activeMaps.length > 0) {
    return BOT_CONFIG.activeMaps.includes(BOT_MAP_LEVEL);
  }
  return true;
}

function scheduleTiamatBotJoin(botId, immediateSlot = false) {
  const minSec = Math.max(0, parseInt(BOT_CONFIG.staggerJoinMinSec) || 4);
  const maxSec = Math.max(minSec + 1, parseInt(BOT_CONFIG.staggerJoinMaxSec) || 35);
  const delayMs = immediateSlot ? rand(600, 3500) : rand(minSec * 1000, maxSec * 1000);
  botJoinState.set(botId, Date.now() + delayMs);
}

function isBotJoined(botId) {
  const joinAt = botJoinState.get(botId);
  return joinAt !== undefined && Date.now() >= joinAt;
}

function getActivityFactor(realPlayerCount) {
  if (realPlayerCount === 0) return 1.0;
  if (realPlayerCount === 1) return 0.90;
  if (realPlayerCount === 2) return 0.80;
  if (realPlayerCount <= 5)  return 0.65;
  if (realPlayerCount <= 10) return 0.50;
  return 0.35;
}

async function botTick() {
  try {
    const tiamatRes = await pool.query(
      `SELECT hp, current_hp, spawn_generation FROM tiamat WHERE id = 1`
    );
    if (tiamatRes.rows.length === 0) return;
    const tiamat = tiamatRes.rows[0];
    const maxHp = parseInt(tiamat.hp) || 40000000;
    const currentHp = tiamat.current_hp !== null ? parseInt(tiamat.current_hp) : null;
    if (!currentHp || currentHp <= 0) return;

    const now = Date.now();
    const currentGen = parseInt(tiamat.spawn_generation) || 1;
    if (lastSeenSpawnGen !== null && lastSeenSpawnGen !== currentGen) {
      // Yeni Tiamat doğmuş: önceki Tiamat'ın bot durumlarını sıfırla
      botHpState.clear();
      botJoinState.clear();
      activeBotIds = null;
      desiredTiamatBotCap = null;
      lastTiamatTargetId = null;
    }
    lastSeenSpawnGen = currentGen;

    const botsAllowed = isTiamatBotsActive();
    let totalBotDamage = 0;
    const damageRecords = [];
    const botAttacks = [];
    let updatedTiamatHp = currentHp;

    if (botsAllowed) {
      const realCount = await pool.query(
        `SELECT COUNT(*) as c FROM players
         WHERE current_map_level = $1 AND (is_bot = FALSE OR is_bot IS NULL)`,
        [BOT_MAP_LEVEL]
      );
      const realPlayers = parseInt(realCount.rows[0].c);
      const factor = getActivityFactor(realPlayers);

      const botRows = await pool.query(
        `SELECT p.id, p.username, p.max_hp, p.ship_level,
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
                  4500
                ) as cannon_dmg,
                COALESCE(
                  (SELECT SUM(pc.equipped)
                   FROM player_cannons pc
                   WHERE pc.player_id = p.id AND pc.equipped > 0),
                  20
                ) as cannon_count
         FROM players p
         WHERE p.bot_map_level = $1 AND p.is_bot = TRUE`,
        [BOT_MAP_LEVEL]
      );

      if (botRows.rows.length > 0) {
        const minCfg = Math.max(1, parseInt(BOT_CONFIG.minTiamatBots) || 5);
        const maxCfg = Math.max(minCfg, parseInt(BOT_CONFIG.maxTiamatBots) || 12);

        if (desiredTiamatBotCap === null) {
          desiredTiamatBotCap = Math.min(botRows.rows.length, rand(minCfg, maxCfg));
          const shuffled = [...botRows.rows].sort(() => Math.random() - 0.5);
          shuffled.forEach((b, idx) => {
            scheduleTiamatBotJoin(b.id, idx < 2);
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
          if (desiredTiamatBotCap > maxCfg) desiredTiamatBotCap = maxCfg;
          if (desiredTiamatBotCap < minCfg) desiredTiamatBotCap = minCfg;
        }

        const repairRatePct = Math.max(1, parseInt(BOT_CONFIG.repairRatePercentPerSec) || 4) / 100;
        const rejoinMinPct = Math.max(50, Math.min(100, parseInt(BOT_CONFIG.rejoinMinHpPercent) || 100)) / 100;
        const retreatPct = Math.max(0, Math.min(40, parseInt(BOT_CONFIG.retreatHpPercent) || 0)) / 100;

        // Ölü veya geri çekilmiş botları bekleme süresi bittikten sonra kenarda tamir et
        for (const bot of botRows.rows) {
          if (!botJoinState.has(bot.id)) scheduleTiamatBotJoin(bot.id, false);
          let state = botHpState.get(bot.id);
          if (!state) {
            state = { currentHp: bot.max_hp, maxHp: bot.max_hp, nextAttackAtMs: now + rand(600, 3400), dead: false, retreating: false, cooldownUntilMs: 0 };
            botHpState.set(bot.id, state);
          } else if (state.dead || state.retreating) {
            if (now < (state.cooldownUntilMs || 0)) continue;
            const healAmount = Math.max(200, Math.floor(state.maxHp * repairRatePct));
            state.currentHp = Math.min(state.maxHp, (state.currentHp || 0) + healAmount);
            const requiredHp = Math.floor(state.maxHp * rejoinMinPct);
            if (state.currentHp >= requiredHp) {
              if (state.currentHp >= state.maxHp || Math.random() < 0.45) {
                state.dead = false;
                state.retreating = false;
                state.nextAttackAtMs = now + rand(1200, 3200);
                botJoinState.set(bot.id, now + rand(1500, 6000));
              }
            }
          }
        }

        const desiredCount = Math.max(minCfg, Math.min(maxCfg, Math.round((desiredTiamatBotCap || maxCfg) * factor)));
        if (!activeBotIds) activeBotIds = new Set();

        if (activeBotIds.size > desiredCount) {
          const toRemove = [...activeBotIds].slice(desiredCount);
          for (const remId of toRemove) {
            activeBotIds.delete(remId);
            await pool.query('UPDATE tiamat_damage SET current_hp = 0 WHERE player_id = $1', [remId]).catch(() => {});
          }
        }

        for (const bid of [...activeBotIds]) {
          const s = botHpState.get(bid);
          if (!s || s.dead || s.retreating) activeBotIds.delete(bid);
        }

        // Her tick'te en fazla 1 yeni bot savaşa katılsın (hepsi birden aynı saniyede girmesin)
        if (activeBotIds.size < desiredCount) {
          const candidates = botRows.rows
            .filter(r => isBotJoined(r.id) && !activeBotIds.has(r.id) && !(botHpState.get(r.id)?.dead) && !(botHpState.get(r.id)?.retreating))
            .sort(() => Math.random() - 0.5);
          if (candidates.length > 0) {
            activeBotIds.add(candidates[0].id);
          }
        }

        const selected = botRows.rows.filter(r => activeBotIds.has(r.id));

        // 1) Kendi top dolum süresi (reload_ms) dolan aktif botlar Tiamat'a tekil atış yapar
        for (const bot of selected) {
          const state = botHpState.get(bot.id);
          if (!state || state.dead || state.retreating) continue;

          if (retreatPct > 0 && state.currentHp > 0 && (state.currentHp / bot.max_hp) <= retreatPct && Math.random() < 0.5) {
            state.retreating = true;
            state.cooldownUntilMs = now + rand(4000, 9000);
            activeBotIds.delete(bot.id);
            await pool.query('UPDATE tiamat_damage SET current_hp = 0 WHERE player_id = $1', [bot.id]).catch(() => {});
            continue;
          }

          if (now < (state.nextAttackAtMs || 0)) continue;

          const reloadMs = Math.max(2000, parseInt(bot.reload_ms) || 2600);
          state.nextAttackAtMs = now + reloadMs + rand(-180, 320);

          const ammoId = 3;
          const cannonDmg = parseInt(bot.cannon_dmg) || 4500;
          const cannonCount = parseInt(bot.cannon_count) || 20;
          let rawDmg = Math.floor((cannonDmg + cannonCount * 50) * 1.6);
          const useBarut = Math.random() < 0.75;
          if (useBarut) rawDmg = Math.floor(rawDmg * 1.10);
          const variance = 0.93 + (Math.random() * 0.14);
          const damage = Math.max(200, Math.round(rawDmg * variance));

          totalBotDamage += damage;
          damageRecords.push({
            id: bot.id,
            username: bot.username,
            shipLevel: bot.ship_level,
            damage,
            currentHp: state.currentHp,
            maxHp: bot.max_hp
          });
          botAttacks.push({
            attackerId: bot.id,
            attackerName: bot.username,
            damage,
            ammoId,
            useBarut
          });
        }

        if (damageRecords.length > 0 && totalBotDamage > 0) {
          const tiamatClient = await pool.connect();
          try {
            await tiamatClient.query('BEGIN');
            const lockRes = await tiamatClient.query(
              'SELECT current_hp FROM tiamat WHERE id = 1 FOR UPDATE'
            );
            let lockedHp = lockRes.rows[0].current_hp !== null ? parseInt(lockRes.rows[0].current_hp) : 0;
            if (lockedHp > 0) {
              const newHp = Math.max(0, lockedHp - totalBotDamage);
              updatedTiamatHp = newHp;
              await tiamatClient.query(
                'UPDATE tiamat SET current_hp = $1 WHERE id = 1',
                [newHp]
              );

              for (const rec of damageRecords) {
                await tiamatClient.query(
                  `INSERT INTO tiamat_damage (player_id, username, ship_level, damage_dealt, current_hp, max_hp, spawn_generation)
                   SELECT $1,$2,$3,$4,$5,$6, spawn_generation FROM tiamat WHERE id = 1
                   ON CONFLICT (player_id) DO UPDATE SET
                     damage_dealt = CASE WHEN tiamat_damage.spawn_generation = EXCLUDED.spawn_generation THEN tiamat_damage.damage_dealt + $4 ELSE $4 END,
                     current_hp = $5,
                     max_hp = $6,
                     ship_level = $3,
                     spawn_generation = EXCLUDED.spawn_generation,
                     last_active = CURRENT_TIMESTAMP`,
                  [rec.id, rec.username, rec.shipLevel, rec.damage, rec.currentHp, rec.maxHp]
                );
              }
            }
            await tiamatClient.query('COMMIT');
          } catch (err) {
            await tiamatClient.query('ROLLBACK');
            console.error('[BOT TIAMAT] Lock error:', err.message);
            return;
          } finally {
            tiamatClient.release();
          }
        }
      }
    } else {
      // Tiamat botları kapatıldıysa sahadaki aktif Tiamat botlarını çek
      if (activeBotIds && activeBotIds.size > 0) {
        activeBotIds.clear();
        await pool.query(
          `UPDATE tiamat_damage SET current_hp = 0
           WHERE player_id IN (SELECT id FROM players WHERE is_bot = TRUE)`
        ).catch(() => {});
      }
    }

    // 2) Tiamat kendi atış süresine göre (2.5sn) her atışta RASTGELE BAŞKA BİR hedefe saldırır
    let bossShot = null;
    if (now - lastTiamatShotMs >= TIAMAT_SHOT_INTERVAL_MS && updatedTiamatHp > 0) {
      lastTiamatShotMs = now;
      const partRes = await pool.query(
        `SELECT td.player_id, td.username, td.current_hp, td.max_hp, COALESCE(p.is_bot, false) AS is_bot
         FROM tiamat_damage td
         LEFT JOIN players p ON p.id = td.player_id
         WHERE td.current_hp > 0 AND td.spawn_generation = (SELECT spawn_generation FROM tiamat WHERE id = 1)`
      );
      if (partRes.rows.length > 0) {
        let poolTargets = partRes.rows;
        if (poolTargets.length > 1 && lastTiamatTargetId != null) {
          const others = poolTargets.filter(r => parseInt(r.player_id) !== lastTiamatTargetId);
          if (others.length > 0) poolTargets = others;
        }
        const chosen = poolTargets[Math.floor(Math.random() * poolTargets.length)];
        const chosenId = parseInt(chosen.player_id);
        lastTiamatTargetId = chosenId;

        const tDmgRes = await pool.query('SELECT damage FROM tiamat WHERE id = 1');
        const baseTiamatDmg = parseInt(tDmgRes.rows[0]?.damage) || 3800;
        const tiamatDmg = Math.max(200, Math.round(baseTiamatDmg * (0.92 + Math.random() * 0.16)));

        const newTargetHp = Math.max(0, parseInt(chosen.current_hp) - tiamatDmg);
        await pool.query('UPDATE tiamat_damage SET current_hp = $1 WHERE player_id = $2', [newTargetHp, chosenId]);

        if (chosen.is_bot) {
          const bState = botHpState.get(chosenId);
          if (bState) {
            bState.currentHp = newTargetHp;
            if (newTargetHp <= 0) {
              const cdMin = Math.max(5, parseInt(BOT_CONFIG.respawnCooldownMinSec) || 20);
              const cdMax = Math.max(cdMin, parseInt(BOT_CONFIG.respawnCooldownMaxSec) || 45);
              bState.dead = true;
              bState.currentHp = 0;
              bState.cooldownUntilMs = now + rand(cdMin * 1000, cdMax * 1000);
              if (activeBotIds) activeBotIds.delete(chosenId);
            }
          }
        } else {
          await pool.query('UPDATE players SET hp = GREATEST(0, hp - $1) WHERE id = $2', [tiamatDmg, chosenId]);
          await pool.query('UPDATE active_fights SET player_hp = GREATEST(0, player_hp - $1) WHERE player_id = $2', [tiamatDmg, chosenId]);
        }

        bossShot = {
          targetHitId: chosenId,
          targetHitName: chosen.username,
          bossDamage: tiamatDmg,
          targetNewHp: newTargetHp
        };
      }
    }

    // Tiamat odasındaki tüm oyunculara botların gemilerini, atışlarını ve Tiamat'ın rastgele tekil saldırısını yayınla
    if (botAttacks.length > 0 || bossShot) {
      try {
        const lbRes = await pool.query(
          `SELECT td.player_id, td.username, td.ship_level, td.damage_dealt, td.current_hp, td.max_hp, p.active_design, p.visual_ship_level, p.pvp_points
           FROM tiamat_damage td
           LEFT JOIN players p ON p.id = td.player_id
           WHERE td.player_id > 0 AND td.spawn_generation = (SELECT spawn_generation FROM tiamat WHERE id = 1)
           ORDER BY td.damage_dealt DESC LIMIT 30`
        );
        const lbWithRanks = await attachRanksToLeaderboard(lbRes.rows);
        broadcastBossHp(0, {
          bossHp: updatedTiamatHp,
          bossMaxHp: maxHp,
          leaderboard: lbWithRanks,
          botAttacks,
          bossShot
        });
      } catch (bErr) {
        console.error('[BOT TIAMAT] Broadcast error:', bErr.message);
      }
    }

    const after = await pool.query(
      'SELECT current_hp FROM tiamat WHERE id = 1'
    );
    if (after.rows.length > 0 && after.rows[0].current_hp !== null && parseInt(after.rows[0].current_hp) <= 0) {
      activeBotIds = null;
      desiredTiamatBotCap = null;
      botHpState.clear();
      botJoinState.clear();
      const respawnDelayMs = Math.floor(Math.random() * (3 * 3600000 - 1 * 3600000 + 1)) + 1 * 3600000;
      await pool.query(
        "UPDATE tiamat SET respawn_at = COALESCE(respawn_at, NOW() + (($1 || ' milliseconds')::interval)) WHERE id = 1",
        [respawnDelayMs]
      ).catch(() => {});

      const { distributeTiamatRewards } = require('../helpers/combat');
      distributeTiamatRewards(null)
        .then(() => console.log(`[BOT TIAMAT] Tiamat defeated — rewards distributed & tiamat_damage cleared`))
        .catch(err => console.error(`[BOT TIAMAT] Reward error:`, err.message));
    }
  } catch (err) {
    console.error('[BOT TIAMAT] Tick error:', err.message);
  } finally {
    tickTimer = setTimeout(botTick, TICK_INTERVAL_MS);
  }
}

const TICK_INTERVAL_MS = 1000;
let tickTimer = null;

function startTiamatBotTicks() {
  console.log(`[BOT TIAMAT] System started — botlar & Tiamat bağımsız atış döngüsü (1sn tick / 2.5sn Tiamat atışı)`);
  if (tickTimer) clearTimeout(tickTimer);
  tickTimer = setTimeout(botTick, TICK_INTERVAL_MS);
}

function stopTiamatBotTicks() {
  if (tickTimer) {
    clearTimeout(tickTimer);
    tickTimer = null;
    activeBotIds = null;
    console.log('[BOT TIAMAT] System stopped');
  }
}

function getTiamatBotStatus() {
  let deadCount = 0;
  let repairingCount = 0;
  for (const [, st] of botHpState.entries()) {
    if (st.dead) deadCount++;
    else if (st.retreating) repairingCount++;
  }
  return {
    activeCount: activeBotIds ? activeBotIds.size : 0,
    desiredCap: desiredTiamatBotCap,
    deadCount,
    repairingCount,
    enabled: isTiamatBotsActive()
  };
}

function resetTiamatBotRuntimeState() {
  if (activeBotIds) activeBotIds.clear();
  activeBotIds = null;
  desiredTiamatBotCap = null;
  botJoinState.clear();
}

module.exports = { startTiamatBotTicks, stopTiamatBotTicks, getTiamatBotStatus, resetTiamatBotRuntimeState };
