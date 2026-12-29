ALTER TABLE steam_forum.users ADD COLUMN library_version bigint NOT NULL DEFAULT 0;

CREATE TABLE steam_forum.user_games (
    user_id uuid NOT NULL REFERENCES steam_forum.users(id) ON DELETE CASCADE,
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    library_status text NOT NULL CHECK (library_status IN ('owned','wishlist','ignored')),
    play_status text CHECK (play_status IN ('backlog','playing','completed','paused','dropped')),
    is_favorite boolean NOT NULL DEFAULT false,
    personal_note text NOT NULL DEFAULT '' CHECK (char_length(personal_note) <= 1000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    version bigint NOT NULL CHECK (version > 0),
    PRIMARY KEY (user_id, steam_appid),
    CHECK ((library_status = 'owned') = (play_status IS NOT NULL)),
    CHECK (library_status <> 'ignored' OR NOT is_favorite),
    CHECK ((play_status IS NOT DISTINCT FROM 'completed') = (completed_at IS NOT NULL))
);

CREATE TABLE steam_forum.user_ratings (
    user_id uuid NOT NULL REFERENCES steam_forum.users(id) ON DELETE CASCADE,
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 10),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, steam_appid)
);

CREATE TABLE steam_forum.user_game_history (
    user_id uuid NOT NULL REFERENCES steam_forum.users(id) ON DELETE CASCADE,
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    view_count integer NOT NULL DEFAULT 1 CHECK (view_count > 0),
    first_viewed_at timestamptz NOT NULL DEFAULT now(),
    last_viewed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, steam_appid)
);
