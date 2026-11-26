INSERT INTO steam_forum.import_batches(id,source_file,source_sha256,record_count,quality_report)
VALUES ('00000000-0000-4000-8000-000000000001','test.csv',repeat('0',64),3,'{}');
INSERT INTO steam_forum.games(steam_appid,name,is_released,release_date,achievement_count,is_free,source_initial_price_usd,metacritic_score,import_batch_id)
VALUES (730,'Counter-Strike 2',true,'2012-08-21',0,true,0,0,'00000000-0000-4000-8000-000000000001'),
       (1000,'Literal 100%_game',true,'2020-01-01',2,false,9.99,80,'00000000-0000-4000-8000-000000000001'),
       (1001,'Unreleased Test',false,NULL,0,false,0,0,'00000000-0000-4000-8000-000000000001');
INSERT INTO steam_forum.game_steam_review_stats(steam_appid,total_reviews,positive_reviews,negative_reviews,review_score_code,review_score_description,positive_percentage,import_batch_id)
VALUES (730,100,90,10,8,'Very Positive',90,'00000000-0000-4000-8000-000000000001'),
       (1000,10,8,2,7,'Positive',80,'00000000-0000-4000-8000-000000000001'),
       (1001,0,0,0,0,'No Reviews',0,'00000000-0000-4000-8000-000000000001');
INSERT INTO steam_forum.genres(name) VALUES
    ('Action'), ('Adventure'), ('Strategy'), ('Aventura'), ('Aventure'), ('Strategie'), ('Stratégie');
INSERT INTO steam_forum.platforms(name) VALUES ('windows');
INSERT INTO steam_forum.game_genres VALUES (730,1), (730,2), (1000,2), (1001,3);
INSERT INTO steam_forum.game_platforms VALUES (730,1);
