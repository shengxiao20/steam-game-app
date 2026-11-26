CREATE TABLE steam_forum.game_source_reviews (
    import_batch_id uuid NOT NULL REFERENCES steam_forum.import_batches(id),
    record_number integer NOT NULL CHECK (record_number > 0),
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    source_data jsonb NOT NULL CHECK (jsonb_typeof(source_data) = 'object'),
    review_text text CHECK (review_text IS NULL OR btrim(review_text) <> ''),
    PRIMARY KEY (import_batch_id, record_number),
    UNIQUE (import_batch_id, steam_appid)
);
CREATE INDEX game_source_reviews_appid_idx ON steam_forum.game_source_reviews(steam_appid, import_batch_id);
