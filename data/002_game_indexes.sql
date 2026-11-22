-- Additive migration. Missing extension files or existing objects are errors.
CREATE EXTENSION pg_trgm WITH SCHEMA steam_forum;

CREATE INDEX games_name_trgm_idx
    ON steam_forum.games USING gin (name steam_forum.gin_trgm_ops);

CREATE INDEX games_name_appid_idx
    ON steam_forum.games (name ASC, steam_appid ASC);

CREATE INDEX games_release_appid_idx
    ON steam_forum.games (release_date DESC NULLS LAST, steam_appid ASC);

ANALYZE steam_forum.games;
ANALYZE steam_forum.game_steam_review_stats;
