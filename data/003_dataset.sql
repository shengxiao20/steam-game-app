-- Retain legacy records while adapting storage for the replacement dataset.
ALTER TABLE steam_forum.raw_games ADD COLUMN source_data jsonb;
UPDATE steam_forum.raw_games r SET source_data = to_jsonb(r) - 'import_batch_id' - 'record_number' - 'source_data';
ALTER TABLE steam_forum.raw_games
    ALTER COLUMN source_data SET NOT NULL,
    ADD CHECK (jsonb_typeof(source_data) = 'object'),
    DROP COLUMN steam_appid, DROP COLUMN name, DROP COLUMN developers,
    DROP COLUMN publishers, DROP COLUMN categories, DROP COLUMN genres,
    DROP COLUMN required_age, DROP COLUMN n_achievements, DROP COLUMN platforms,
    DROP COLUMN is_released, DROP COLUMN release_date, DROP COLUMN additional_content,
    DROP COLUMN total_reviews, DROP COLUMN total_positive, DROP COLUMN total_negative,
    DROP COLUMN review_score, DROP COLUMN review_score_desc, DROP COLUMN positive_percentual,
    DROP COLUMN metacritic, DROP COLUMN is_free, DROP COLUMN "price_initial (USD)";

ALTER TABLE steam_forum.games RENAME COLUMN source_initial_price_usd TO source_price;
ALTER TABLE steam_forum.games
    ALTER COLUMN name DROP NOT NULL,
    ALTER COLUMN is_released DROP NOT NULL,
    ALTER COLUMN achievement_count DROP NOT NULL,
    ALTER COLUMN is_free DROP NOT NULL,
    ALTER COLUMN source_price DROP NOT NULL,
    ALTER COLUMN metacritic_score DROP NOT NULL,
    DROP CONSTRAINT games_check,
    ADD COLUMN source_price_currency text CHECK (source_price_currency ~ '^[A-Z]{3}$'),
    ADD COLUMN price_status text CHECK (price_status IN ('free', 'paid', 'unavailable')),
    ADD COLUMN dlc_count integer CHECK (dlc_count >= 0),
    ADD COLUMN steam_store_available boolean;
UPDATE steam_forum.games SET source_price_currency = 'USD', price_status = CASE WHEN is_free THEN 'free' ELSE 'paid' END;
COMMENT ON COLUMN steam_forum.games.source_price IS 'Source price; its currency and price history are unknown when the source omits them.';
COMMENT ON COLUMN steam_forum.games.is_released IS 'Legacy source flag; NULL when the replacement source provides no release-status flag.';
ALTER TABLE steam_forum.game_steam_review_stats
    ALTER COLUMN review_score_code DROP NOT NULL,
    ALTER COLUMN review_score_description DROP NOT NULL,
    ALTER COLUMN positive_percentage DROP NOT NULL;

CREATE TABLE steam_forum.tags (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> '')
);
CREATE TABLE steam_forum.game_tags (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    tag_id integer NOT NULL REFERENCES steam_forum.tags(id),
    vote_count integer CHECK (vote_count >= 0),
    PRIMARY KEY (steam_appid, tag_id)
);
CREATE INDEX game_tags_reverse_idx ON steam_forum.game_tags(tag_id, steam_appid);
