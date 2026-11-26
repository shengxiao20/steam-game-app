-- Keep the nullable review label in the API contract. Current imports may leave it unknown.
ALTER TABLE steam_forum.game_steam_review_stats
    ADD COLUMN review_score_description text;
