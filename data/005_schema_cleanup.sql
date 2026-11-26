-- Remove obsolete current-dataset storage. Historical source JSON remains unchanged.
LOCK TABLE steam_forum.games, steam_forum.game_steam_review_stats,
    steam_forum.game_additional_content IN ACCESS EXCLUSIVE MODE;

DO $cleanup$ BEGIN
    IF EXISTS (SELECT 1 FROM steam_forum.game_additional_content) THEN
        RAISE EXCEPTION 'Additional content contains data; cleanup requires an empty table'
            USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM steam_forum.game_steam_review_stats
        WHERE review_score_code IS NOT NULL OR review_score_description IS NOT NULL) THEN
        RAISE EXCEPTION 'Review score labels contain data; cleanup requires unused columns'
            USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_index
        WHERE indexrelid = 'steam_forum.games_name_appid_idx'::regclass
            AND indisvalid AND indisready
    ) THEN
        RAISE EXCEPTION 'The replacement name index must be available before cleanup'
            USING ERRCODE = '55000';
    END IF;
END $cleanup$;

DROP TABLE steam_forum.game_additional_content;
ALTER TABLE steam_forum.game_steam_review_stats
    DROP COLUMN review_score_code, DROP COLUMN review_score_description;
DROP INDEX steam_forum.games_name_idx;
