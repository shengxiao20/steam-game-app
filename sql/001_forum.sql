-- Incremental, one-time migration. Run in one transaction after the game import.
-- Existing forum tables are an error. No game data is changed.
CREATE TABLE steam_forum.schema_migrations (
    version text PRIMARY KEY,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE steam_forum.users (
    id uuid PRIMARY KEY,
    username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,24}$'),
    password_hash text NOT NULL,
    role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE steam_forum.sessions (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    user_id uuid NOT NULL REFERENCES steam_forum.users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_idx ON steam_forum.sessions(user_id);
CREATE INDEX sessions_expiry_idx ON steam_forum.sessions(expires_at);

CREATE TABLE steam_forum.threads (
    id uuid PRIMARY KEY,
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    author_id uuid NOT NULL REFERENCES steam_forum.users(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120 AND btrim(title) <> ''),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000 AND btrim(body) <> ''),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamptz,
    hidden_at timestamptz,
    CHECK (updated_at >= created_at)
);
CREATE INDEX threads_game_idx ON steam_forum.threads(steam_appid, created_at DESC, id DESC)
    WHERE deleted_at IS NULL AND hidden_at IS NULL;
CREATE INDEX threads_author_idx ON steam_forum.threads(author_id, created_at DESC);

CREATE TABLE steam_forum.replies (
    id uuid PRIMARY KEY,
    thread_id uuid NOT NULL REFERENCES steam_forum.threads(id),
    author_id uuid NOT NULL REFERENCES steam_forum.users(id),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000 AND btrim(body) <> ''),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamptz,
    hidden_at timestamptz,
    CHECK (updated_at >= created_at)
);
CREATE INDEX replies_thread_idx ON steam_forum.replies(thread_id, created_at, id)
    WHERE deleted_at IS NULL AND hidden_at IS NULL;
CREATE INDEX replies_author_idx ON steam_forum.replies(author_id, created_at DESC);
