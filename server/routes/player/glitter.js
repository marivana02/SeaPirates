const express = require('express');
const router = express.Router();
const pool = require('../../config/db');
const authMiddleware = require('../../middleware/auth');
const { checkAndApplyLevelUp, getNextLevelXp } = require('../../helpers/levelUp');
const { upsertAmmo } = require('../../helpers/rewards');
const QUESTS = require('../../config/questsData');

const GLITTER_CONFIG = {
  HOURLY_LIMIT: 100,
  HISTORY_CLEANUP_MS: 1800000,
  MIN_INTERVAL_MS: 400,   // iki toplama arası en az
  WINDOW_MS: 10000,       // kayan pencere
  MAX_PER_WINDOW: 8,      // pencere başına en fazla toplama (meşru maks ~7)
};

const glitterClickHistory = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [playerId, history] of glitterClickHistory) {
    const lastTime = history.length > 0 ? history[history.length - 1].timestamp : 0;
    if (now - lastTime > GLITTER_CONFIG.HISTORY_CLEANUP_MS) {
      glitterClickHistory.delete(playerId);
    }
  }
}, 900000);

router.get('/glitter/status', authMiddleware, async (req, res) => {
  const playerId = req.player.id;
  const currentHour = Math.floor(Date.now() / 3600000);
  try {
    const pRes = await pool.query(
      'SELECT glitter_hour, glitter_hour_count FROM players WHERE id = $1',
      [playerId]
    );
    if (pRes.rows.length === 0) {
      return res.status(404).json({ error: 'err_player_not_found' });
    }
    let { glitter_hour, glitter_hour_count } = pRes.rows[0];
    if (glitter_hour < currentHour) {
      glitter_hour_count = 0;
    }
    const remaining = Math.max(0, GLITTER_CONFIG.HOURLY_LIMIT - glitter_hour_count);
    res.json({ remaining, limit: GLITTER_CONFIG.HOURLY_LIMIT });
  } catch (err) {
    console.error('Glitter status error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/glitter/collect', authMiddleware, async (req, res) => {
  const playerId = req.player.id;
  const { clickX, clickY, mouseDelta } = req.body || {};
  const now = Date.now();
  const currentHour = Math.floor(now / 3600000);

  const history = glitterClickHistory.get(playerId) || [];

  // Sunucu tarafı oto-tıklama koruması (frontend 'err_glitter_too_fast'i sessizce yok sayar).
  // Ekranda en fazla 3 glitter, 2-3.5 sn'de bir spawn -> gerçek oyuncu bu sınırlara takılmaz.
  const last = history.length > 0 ? history[history.length - 1].timestamp : 0;
  const recentCount = history.filter(h => now - h.timestamp < GLITTER_CONFIG.WINDOW_MS).length;
  if (now - last < GLITTER_CONFIG.MIN_INTERVAL_MS || recentCount >= GLITTER_CONFIG.MAX_PER_WINDOW) {
    return res.status(429).json({ error: 'err_glitter_too_fast' });
  }
  // Await'lerden ÖNCE kaydet ki paralel istekler de sayılsın
  history.push({ timestamp: now, x: clickX, y: clickY, mouseDelta });
  if (history.length > 15) history.shift();
  glitterClickHistory.set(playerId, history);

  try {
    const roll = Math.floor(Math.random() * 100);

    let xpReward = 0;
    let goldReward = 0;
    let pearlReward = 0;
    let ammoReward = null;

    if (roll < 35) {
      xpReward = Math.floor(Math.random() * 5) + 1;
    } else if (roll < 70) {
      goldReward = Math.floor(Math.random() * 101) + 100;
    } else if (roll < 88) {
      const qty = Math.floor(Math.random() * 51) + 100;
      ammoReward = { type: 2, name: 'Hollow Shot', qty };
    } else if (roll < 96) {
      pearlReward = Math.floor(Math.random() * 3) + 3;
    } else {
      const qty = Math.floor(Math.random() * 41) + 10;
      ammoReward = { type: 3, name: 'Explosive Shot', qty };
    }

    const glitterClient = await pool.connect();
    try {
      await glitterClient.query('BEGIN');

      // Atomic hourly limit check: yalnızca limit aşılmamışsa güncelle
      const upRes = await glitterClient.query(
        `UPDATE players 
         SET gold = gold + $1, 
             pearl = pearl + $2, 
             xp = xp + $3,
             glitter_hour = CASE WHEN glitter_hour < $4 THEN $4 ELSE glitter_hour END,
             glitter_hour_count = CASE WHEN glitter_hour < $4 THEN 1 ELSE glitter_hour_count + 1 END,
             quest_glitters = CASE WHEN active_quest_id IS NOT NULL THEN COALESCE(quest_glitters, 0) + 1 ELSE COALESCE(quest_glitters, 0) END,
             quest_glitters2 = CASE WHEN active_quest_id2 IS NOT NULL THEN COALESCE(quest_glitters2, 0) + 1 ELSE COALESCE(quest_glitters2, 0) END
         WHERE id = $5
         AND (glitter_hour < $4 OR glitter_hour_count < $6)`,
        [goldReward, pearlReward, xpReward, currentHour, playerId, GLITTER_CONFIG.HOURLY_LIMIT]
      );

      if (upRes.rowCount === 0) {
        await glitterClient.query('ROLLBACK');
        return res.status(429).json({ error: 'err_glitter_hourly_limit', remaining: 0, glitterLimit: GLITTER_CONFIG.HOURLY_LIMIT });
      }

      // Ammo ödülünü de transaction içinde ver
      if (ammoReward) {
        await glitterClient.query(
          `INSERT INTO player_ammo (player_id, ammo_type, quantity) VALUES ($1, $2, $3)
           ON CONFLICT (player_id, ammo_type) DO UPDATE SET quantity = player_ammo.quantity + $3`,
          [playerId, ammoReward.type, ammoReward.qty]
        );
      }

      // Quest güncellemeleri transaction içinde
      const qRes = await glitterClient.query(
        'SELECT active_quest_id, active_quest_id2, bonus_quest_id, quest_progress, quest_progress2, bonus_quest_progress FROM players WHERE id = $1',
        [playerId]
      );
      if (qRes.rows.length > 0) {
        const qRow = qRes.rows[0];

        const updateGlitterProgress = async (questId, progressArr, progressCol) => {
          if (!questId) return;
          const questDef = QUESTS[questId];
          if (!questDef || !questDef.objectives) return;
          let progress = progressArr || [];
          let needUpdate = false;
          questDef.objectives.forEach((obj, i) => {
            if (obj.type === 'glitter') {
              progress[i] = (progress[i] || 0) + 1;
              needUpdate = true;
            }
          });
          if (needUpdate) {
            await glitterClient.query(
              `UPDATE players SET ${progressCol} = $1 WHERE id = $2`,
              [JSON.stringify(progress), playerId]
            );
          }
        };

        await updateGlitterProgress(qRow.active_quest_id, qRow.quest_progress, 'quest_progress');
        await updateGlitterProgress(qRow.active_quest_id2, qRow.quest_progress2, 'quest_progress2');
        await updateGlitterProgress(qRow.bonus_quest_id, qRow.bonus_quest_progress, 'bonus_quest_progress');
      }

      await glitterClient.query('COMMIT');
    } catch (txErr) {
      await glitterClient.query('ROLLBACK');
      console.error('Glitter transaction error:', txErr);
      throw txErr;
    } finally {
      glitterClient.release();
    }

    const updatedRes = await pool.query(
      'SELECT gold, pearl, xp, level, glitter_hour_count FROM players WHERE id = $1',
      [playerId]
    );
    const p = updatedRes.rows[0];
    const remaining = Math.max(0, GLITTER_CONFIG.HOURLY_LIMIT - parseInt(p.glitter_hour_count || 0));

    const { leveledUp, newLevel } = await checkAndApplyLevelUp(pool, playerId, p.xp, p.level);
    if (leveledUp) {
      p.level = newLevel;
    }

    const xpNext = await getNextLevelXp(pool, newLevel);

    res.json({
      message: 'Glitter collected successfully!',
      rewards: {
        gold: goldReward,
        xp: xpReward,
        pearl: pearlReward,
        ammo: ammoReward
      },
      player: {
        gold: parseInt(p.gold),
        pearl: parseInt(p.pearl),
        xp: parseInt(p.xp),
        level: p.level,
        xpNext: xpNext
      },
      glitterRemaining: remaining,
      glitterLimit: GLITTER_CONFIG.HOURLY_LIMIT,
      leveledUp,
      newLevel
    });

  } catch (err) {
    console.error("Glitter Collect Error:", err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
