CREATE INDEX user_games_status_idx ON steam_forum.user_games(user_id, library_status, updated_at DESC, steam_appid);
CREATE INDEX user_games_favorites_idx ON steam_forum.user_games(user_id, updated_at DESC, steam_appid) WHERE is_favorite;
CREATE INDEX user_ratings_score_idx ON steam_forum.user_ratings(user_id, rating DESC, steam_appid);
CREATE INDEX user_history_recent_idx ON steam_forum.user_game_history(user_id, last_viewed_at DESC, steam_appid);
