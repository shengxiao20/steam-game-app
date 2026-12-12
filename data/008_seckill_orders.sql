CREATE TABLE steam_forum.seckill_orders (
    id bigint PRIMARY KEY,
    campaign_id text NOT NULL REFERENCES steam_forum.seckill_campaigns(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES steam_forum.users(id),
    code text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT seckill_orders_one_per_user UNIQUE (campaign_id, user_id),
    CONSTRAINT seckill_orders_unique_code UNIQUE (campaign_id, code),
    CONSTRAINT seckill_orders_code_fk FOREIGN KEY (campaign_id, code)
        REFERENCES steam_forum.seckill_codes (campaign_id, code)
);

CREATE INDEX seckill_orders_campaign_created_idx
    ON steam_forum.seckill_orders (campaign_id, created_at DESC);
