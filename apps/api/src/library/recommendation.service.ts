import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Recommendation, Suggestions } from '@steam-forum/contracts';
import { CONFIG, type AppConfig } from '../config';
import { Database } from '../database';
import { GAME_FIELDS } from '../games/games.service';
import { redisKeyNamespace } from '../redis/redis.constants';
import { RedisService } from '../redis/redis.service';

// Identifiers are fixed here. All profile data is passed as SQL parameters.
const facets = [
  { key: 'tag', table: 'tags', weight: 40, title: '标签' },
  { key: 'genre', table: 'genres', weight: 25, title: '类型' },
  { key: 'company', table: 'companies', weight: 15, title: '开发商' },
  { key: 'platform', table: 'platforms', weight: 5, title: '平台' },
];
const role = (key: string) => key === 'company' ? "AND x.role='developer'" : '';
const profileSql = `WITH signals AS (
  SELECT steam_appid, sum(points) AS points FROM (
    SELECT steam_appid, (CASE WHEN is_favorite THEN 5 ELSE 0 END +
      CASE WHEN library_status='wishlist' OR play_status IN ('completed','playing') THEN 2 ELSE 0 END) AS points
      FROM steam_forum.user_games WHERE user_id=$1
    UNION ALL SELECT steam_appid, CASE WHEN rating>=9 THEN 5 WHEN rating>=7 THEN 3 WHEN rating<=4 THEN -3 ELSE 0 END
      FROM steam_forum.user_ratings WHERE user_id=$1
    UNION ALL SELECT steam_appid, least(view_count,3)*0.5 FROM steam_forum.user_game_history WHERE user_id=$1
  ) events WHERE NOT EXISTS (SELECT 1 FROM steam_forum.user_games l WHERE l.user_id=$1
    AND l.steam_appid=events.steam_appid AND l.library_status='ignored')
  GROUP BY steam_appid
)
${facets.map(({ key, table, title }) => `(SELECT '${key}' AS kind,d.id,'${title} · '||d.name AS label,
  sum(points)::float AS strength FROM signals JOIN steam_forum.game_${table} x USING(steam_appid)
  JOIN steam_forum.${table} d ON d.id=x.${key}_id ${role(key)}
  GROUP BY d.id HAVING sum(points)>0 ORDER BY strength DESC,d.id LIMIT 8)`).join(' UNION ALL ')}`;

const matchSql = facets.map(({ key, table }) => `SELECT x.steam_appid,p.kind,p.label,p.points
  FROM jsonb_to_recordset($2::jsonb) AS p(kind text,id int,label text,points float)
  JOIN steam_forum.game_${table} x ON x.${key}_id=p.id ${role(key)} WHERE p.kind='${key}'`).join(' UNION ALL ');

@Injectable()
export class RecommendationService {
  private readonly logger = new Logger(RecommendationService.name);
  constructor(private readonly db: Database, private readonly redis: RedisService,
    @Inject(CONFIG) private readonly config: AppConfig) {}

  async suggest(user: string): Promise<Suggestions> {
    const [row] = await this.db.query<{ version: string }>(
      'SELECT library_version AS version FROM steam_forum.users WHERE id=$1', [user]);
    const key = `${redisKeyNamespace(this.config.databaseUrl)}:library:v1:${user}:${row!.version}`;
    try {
      const cached = await this.redis.get(key);
      if (cached) return JSON.parse(cached);
    } catch { this.logger.warn('推荐缓存读取失败，使用数据库'); }
    const result = await this.compute(user);
    try { await this.redis.setEx(key, 600, JSON.stringify(result)); }
    catch { this.logger.warn('推荐缓存写入失败'); }
    return result;
  }

  private async compute(user: string): Promise<Suggestions> {
    const profile = await this.db.query<{ kind: string; id: number; strength: number; label: string }>(profileSql, [user]);
    let denominator = 15;
    const weights = facets.flatMap(({ key, weight }) => {
      const group = profile.filter(p => p.kind === key);
      if (!group.length) return [];
      denominator += weight;
      return group.map(p => ({ ...p, points: weight * p.strength / group[0]!.strength }));
    });
    // Only the strongest match per facet counts. Smooth small samples toward 70% (100 prior reviews).
    const items = await this.db.query<Recommendation>(`WITH matches AS (${matchSql}),
      best AS (SELECT DISTINCT ON (steam_appid,kind) * FROM matches ORDER BY steam_appid,kind,points DESC,label),
      affinity AS (SELECT steam_appid,sum(points) AS bonus,array_agg(label ORDER BY points DESC,label) AS labels
        FROM best GROUP BY steam_appid),
      ranked AS (SELECT s.steam_appid, s.total_reviews,
        (coalesce(a.bonus,0) + 15.0*(s.positive_reviews+70)/(s.total_reviews+100.0))*100/$3 AS value,
        coalesce(a.labels[1:3],ARRAY['综合好评率与评价数量']) AS reasons
        FROM steam_forum.game_steam_review_stats s LEFT JOIN affinity a USING(steam_appid)
        WHERE NOT EXISTS (SELECT 1 FROM steam_forum.user_games l WHERE l.user_id=$1 AND l.steam_appid=s.steam_appid)
        AND NOT EXISTS (SELECT 1 FROM steam_forum.user_ratings r WHERE r.user_id=$1 AND r.steam_appid=s.steam_appid)
        AND (a.bonus IS NOT NULL OR s.total_reviews>=100)
        ORDER BY value DESC,s.total_reviews DESC,s.steam_appid LIMIT 48)
      SELECT ${GAME_FIELDS},round(k.value)::int AS score,k.reasons FROM ranked k
      JOIN steam_forum.games g USING(steam_appid) JOIN steam_forum.game_steam_review_stats s USING(steam_appid)
      ORDER BY k.value DESC,k.total_reviews DESC,k.steam_appid`, [user, JSON.stringify(weights), denominator]);
    const preferences = weights.sort((a,b) => b.points-a.points).slice(0,6).map(p => p.label);
    return { items, preferences, personalized: preferences.length > 0 };
  }
}
