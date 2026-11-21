-- Read-only verification of the imported dataset.
SELECT current_database() AS database_name, current_user AS database_user;

SELECT id, source_file, source_sha256, record_count, imported_at,
       quality_report -> 'quality_issues' AS quality_issues,
       quality_report -> 'deduplicated_relation_items' AS deduplicated_relation_items
FROM steam_forum.import_batches;

SELECT 'raw_games' AS table_name, count(*) AS row_count FROM steam_forum.raw_games
UNION ALL SELECT 'games', count(*) FROM steam_forum.games
UNION ALL SELECT 'game_steam_review_stats', count(*) FROM steam_forum.game_steam_review_stats
UNION ALL SELECT 'companies', count(*) FROM steam_forum.companies
UNION ALL SELECT 'game_companies', count(*) FROM steam_forum.game_companies
UNION ALL SELECT 'genres', count(*) FROM steam_forum.genres
UNION ALL SELECT 'game_genres', count(*) FROM steam_forum.game_genres
UNION ALL SELECT 'categories', count(*) FROM steam_forum.categories
UNION ALL SELECT 'game_categories', count(*) FROM steam_forum.game_categories
UNION ALL SELECT 'platforms', count(*) FROM steam_forum.platforms
UNION ALL SELECT 'game_platforms', count(*) FROM steam_forum.game_platforms
UNION ALL SELECT 'game_additional_content', count(*) FROM steam_forum.game_additional_content
ORDER BY table_name;

SELECT count(*) AS missing_or_changed_game_rows
FROM steam_forum.raw_games r
LEFT JOIN steam_forum.games g ON g.steam_appid = r.steam_appid::integer
WHERE g.steam_appid IS NULL
   OR g.import_batch_id <> r.import_batch_id
   OR g.name <> r.name
   OR g.is_free <> r.is_free::boolean
   OR g.is_released <> r.is_released::boolean
   OR g.achievement_count <> r.n_achievements::integer
   OR g.metacritic_score <> r.metacritic::smallint
   OR g.source_initial_price_usd <> r."price_initial (USD)"::numeric
   OR g.release_date IS DISTINCT FROM
      CASE WHEN r.release_date = 'Not Released' THEN NULL ELSE r.release_date::date END;

SELECT count(*) AS missing_or_changed_review_rows
FROM steam_forum.raw_games r
LEFT JOIN steam_forum.game_steam_review_stats s ON s.steam_appid = r.steam_appid::integer
WHERE s.steam_appid IS NULL
   OR s.import_batch_id <> r.import_batch_id
   OR s.total_reviews <> r.total_reviews::integer
   OR s.positive_reviews <> r.total_positive::integer
   OR s.negative_reviews <> r.total_negative::integer
   OR s.review_score_code <> r.review_score::numeric
   OR s.review_score_description <> r.review_score_desc
   OR s.positive_percentage <> r.positive_percentual::numeric;

SELECT p.name AS platform, count(*) AS game_count
FROM steam_forum.game_platforms gp
JOIN steam_forum.platforms p ON p.id = gp.platform_id
GROUP BY p.name
ORDER BY p.name;
