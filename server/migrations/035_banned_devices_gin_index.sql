-- Up
-- Auth middleware'deki cihaz-ban kontrolü (banned_devices @> ARRAY[...]) her API isteğinde çalışıyor.
-- GIN index olmadan tüm players tablosu taranıyordu.
CREATE INDEX IF NOT EXISTS idx_players_banned_devices ON players USING GIN (banned_devices);

-- Down
DROP INDEX IF EXISTS idx_players_banned_devices;
