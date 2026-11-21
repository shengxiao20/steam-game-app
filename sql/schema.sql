-- First import only. An existing schema is an error, not an overwrite request.
CREATE SCHEMA steam_forum;

CREATE TABLE steam_forum.import_batches (
    id uuid PRIMARY KEY,
    source_file text NOT NULL,
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    record_count integer NOT NULL CHECK (record_count > 0),
    quality_report jsonb NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Preserve source names and source values, including known suspect fields.
CREATE TABLE steam_forum.raw_games (
    import_batch_id uuid NOT NULL REFERENCES steam_forum.import_batches(id),
    record_number integer NOT NULL CHECK (record_number > 0),
    steam_appid text NOT NULL,
    name text NOT NULL,
    developers text NOT NULL,
    publishers text NOT NULL,
    categories text NOT NULL,
    genres text NOT NULL,
    required_age text NOT NULL,
    n_achievements text NOT NULL,
    platforms text NOT NULL,
    is_released text NOT NULL,
    release_date text NOT NULL,
    additional_content text NOT NULL,
    total_reviews text NOT NULL,
    total_positive text NOT NULL,
    total_negative text NOT NULL,
    review_score text NOT NULL,
    review_score_desc text NOT NULL,
    positive_percentual text NOT NULL,
    metacritic text NOT NULL,
    is_free text NOT NULL,
    "price_initial (USD)" text NOT NULL,
    PRIMARY KEY (import_batch_id, record_number)
);

CREATE TABLE steam_forum.games (
    steam_appid integer PRIMARY KEY CHECK (steam_appid > 0),
    name text NOT NULL CHECK (name <> ''),
    is_released boolean NOT NULL,
    release_date date,
    achievement_count integer NOT NULL CHECK (achievement_count >= 0),
    is_free boolean NOT NULL,
    source_initial_price_usd numeric(10,2) NOT NULL CHECK (source_initial_price_usd >= 0),
    metacritic_score smallint NOT NULL CHECK (metacritic_score BETWEEN 0 AND 100),
    import_batch_id uuid NOT NULL REFERENCES steam_forum.import_batches(id),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (is_released = (release_date IS NOT NULL))
);
COMMENT ON COLUMN steam_forum.games.source_initial_price_usd IS
    'Source CSV price_initial (USD), not a verified current Steam price.';
COMMENT ON COLUMN steam_forum.games.metacritic_score IS
    'Source value preserved. Zero has not been interpreted as missing or a rated zero.';
COMMENT ON COLUMN steam_forum.raw_games.required_age IS
    'Suspect source field: equals metacritic in every record of the initial dataset. Not imported as an age restriction.';

CREATE TABLE steam_forum.game_steam_review_stats (
    steam_appid integer PRIMARY KEY REFERENCES steam_forum.games(steam_appid),
    total_reviews integer NOT NULL CHECK (total_reviews >= 0),
    positive_reviews integer NOT NULL CHECK (positive_reviews >= 0),
    negative_reviews integer NOT NULL CHECK (negative_reviews >= 0),
    review_score_code smallint NOT NULL CHECK (review_score_code BETWEEN 0 AND 9),
    review_score_description text NOT NULL,
    positive_percentage numeric(5,2) NOT NULL CHECK (positive_percentage BETWEEN 0 AND 100),
    import_batch_id uuid NOT NULL REFERENCES steam_forum.import_batches(id),
    CHECK (total_reviews = positive_reviews + negative_reviews)
);

CREATE TABLE steam_forum.companies (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> '')
);
CREATE TABLE steam_forum.game_companies (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    company_id bigint NOT NULL REFERENCES steam_forum.companies(id),
    role text NOT NULL CHECK (role IN ('developer', 'publisher')),
    PRIMARY KEY (steam_appid, company_id, role)
);

CREATE TABLE steam_forum.genres (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> '')
);
CREATE TABLE steam_forum.game_genres (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    genre_id integer NOT NULL REFERENCES steam_forum.genres(id),
    PRIMARY KEY (steam_appid, genre_id)
);

CREATE TABLE steam_forum.categories (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> '')
);
CREATE TABLE steam_forum.game_categories (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    category_id integer NOT NULL REFERENCES steam_forum.categories(id),
    PRIMARY KEY (steam_appid, category_id)
);

CREATE TABLE steam_forum.platforms (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name IN ('windows', 'mac', 'linux'))
);
CREATE TABLE steam_forum.game_platforms (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    platform_id integer NOT NULL REFERENCES steam_forum.platforms(id),
    PRIMARY KEY (steam_appid, platform_id)
);

CREATE TABLE steam_forum.game_additional_content (
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    position integer NOT NULL CHECK (position > 0),
    name text NOT NULL CHECK (name <> ''),
    PRIMARY KEY (steam_appid, position)
);
COMMENT ON TABLE steam_forum.game_additional_content IS
    'Ordered source names only. The source contains no additional-content Steam App IDs.';

CREATE INDEX games_name_idx ON steam_forum.games(name);
CREATE INDEX steam_review_popularity_idx ON steam_forum.game_steam_review_stats(total_reviews DESC, steam_appid);
CREATE INDEX game_companies_reverse_idx ON steam_forum.game_companies(company_id, role, steam_appid);
CREATE INDEX game_genres_reverse_idx ON steam_forum.game_genres(genre_id, steam_appid);
CREATE INDEX game_categories_reverse_idx ON steam_forum.game_categories(category_id, steam_appid);
CREATE INDEX game_platforms_reverse_idx ON steam_forum.game_platforms(platform_id, steam_appid);
