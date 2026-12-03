-- One mock-code campaign for Counter-Strike 2 (Steam AppID 730).
CREATE TABLE steam_forum.seckill_campaigns (
    id text PRIMARY KEY,
    steam_appid integer NOT NULL REFERENCES steam_forum.games(steam_appid),
    capacity integer NOT NULL CHECK (capacity > 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE steam_forum.seckill_codes (
    campaign_id text NOT NULL REFERENCES steam_forum.seckill_campaigns(id) ON DELETE CASCADE,
    code text NOT NULL CHECK (code LIKE 'MOCK-STEAM-730-%'),
    claimed_by uuid REFERENCES steam_forum.users(id),
    claimed_at timestamptz,
    PRIMARY KEY (campaign_id, code),
    CONSTRAINT seckill_codes_one_per_user UNIQUE (campaign_id, claimed_by),
    CHECK ((claimed_by IS NULL) = (claimed_at IS NULL))
);
CREATE INDEX seckill_codes_available_idx
    ON steam_forum.seckill_codes(campaign_id, code)
    WHERE claimed_by IS NULL;

INSERT INTO steam_forum.seckill_campaigns (id, steam_appid, capacity)
VALUES ('cs2-free-20', 730, 20);

INSERT INTO steam_forum.seckill_codes (campaign_id, code)
SELECT 'cs2-free-20', 'MOCK-STEAM-730-' || lpad(slot::text, 3, '0')
FROM generate_series(1, 20) AS slot;
