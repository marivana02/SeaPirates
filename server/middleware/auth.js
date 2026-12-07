const jwt = require('jsonwebtoken');
const pool = require('../config/db');

module.exports = async (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Token bulunamadı' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.player = decoded;

        try {
            // Tek sorgu: admin/ban/oturum sayacı (eskiden 2 ayrı sorguydu)
            const userRes = await pool.query(
                'SELECT is_admin, is_banned, ban_expires_at, session_counter FROM players WHERE id = $1',
                [decoded.id]
            );
            if (userRes.rows.length === 0) {
                return res.status(401).json({ error: 'Account not found' });
            }
            const user = userRes.rows[0];

            req.player.isAdmin = !!user.is_admin;

            if (user.is_banned) {
                if (user.ban_expires_at && new Date(user.ban_expires_at) < new Date()) {
                    await pool.query(
                        'UPDATE players SET is_banned = false, ban_reason = NULL, banned_at = NULL, ban_expires_at = NULL WHERE id = $1',
                        [decoded.id]
                    );
                } else {
                    return res.status(403).json({ error: 'err_account_banned' });
                }
            }

            const dbCounter = user.session_counter;
            if (dbCounter !== null && dbCounter !== undefined && decoded.session_counter !== undefined && decoded.session_counter !== dbCounter) {
                return res.status(401).json({ error: 'err_session_expired' });
            }

            const deviceId = req.headers['x-device-id'];
            if (deviceId) {
                // @> operatörü GIN index kullanabilir (migration 035); "= ANY()" her istekte tüm tabloyu tarıyordu
                const bannedDevice = await pool.query(
                    'SELECT 1 FROM players WHERE banned_devices @> ARRAY[$1]::text[] LIMIT 1',
                    [String(deviceId).slice(0, 255)]
                );
                if (bannedDevice.rows.length > 0) {
                    return res.status(403).json({ error: 'err_device_banned' });
                }
            }
        } catch (dbErr) {
            console.error('Auth check error:', dbErr.message);
            return res.status(503).json({ error: 'Database error, please try again' });
        }

        next();
    } catch (err) {
        return res.status(401).json({ error: 'Geçersiz token' });
    }
};