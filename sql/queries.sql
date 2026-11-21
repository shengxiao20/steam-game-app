-- Games with the most source Steam reviews.
SELECT g.steam_appid, g.name, s.total_reviews, s.positive_percentage,
       g.is_free, g.source_initial_price_usd
FROM steam_forum.games g
JOIN steam_forum.game_steam_review_stats s USING (steam_appid)
ORDER BY s.total_reviews DESC, g.steam_appid
LIMIT 10;

-- Action games that support Linux. EXISTS avoids duplicate game rows.
SELECT g.steam_appid, g.name, g.release_date
FROM steam_forum.games g
WHERE EXISTS (
    SELECT 1 FROM steam_forum.game_genres gg
    JOIN steam_forum.genres genre ON genre.id = gg.genre_id
    WHERE gg.steam_appid = g.steam_appid AND genre.name = 'Action'
) AND EXISTS (
    SELECT 1 FROM steam_forum.game_platforms gp
    JOIN steam_forum.platforms platform ON platform.id = gp.platform_id
    WHERE gp.steam_appid = g.steam_appid AND platform.name = 'linux'
)
ORDER BY g.steam_appid
LIMIT 10;

-- One game's metadata. Independent arrays avoid multiplying joined relations.
SELECT g.steam_appid, g.name, g.release_date,
       ARRAY(
           SELECT genre.name FROM steam_forum.game_genres gg
           JOIN steam_forum.genres genre ON genre.id = gg.genre_id
           WHERE gg.steam_appid = g.steam_appid ORDER BY genre.name
       ) AS genres,
       ARRAY(
           SELECT platform.name FROM steam_forum.game_platforms gp
           JOIN steam_forum.platforms platform ON platform.id = gp.platform_id
           WHERE gp.steam_appid = g.steam_appid ORDER BY platform.name
       ) AS platforms,
       ARRAY(
           SELECT company.name FROM steam_forum.game_companies gc
           JOIN steam_forum.companies company ON company.id = gc.company_id
           WHERE gc.steam_appid = g.steam_appid AND gc.role = 'developer'
           ORDER BY company.name
       ) AS developers
FROM steam_forum.games g
WHERE g.steam_appid = 730;
