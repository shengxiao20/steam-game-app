import { Injectable, NotFoundException } from '@nestjs/common';
import type { Filters, Game, GameDetail, Page } from '@steam-forum/contracts';
import { Database } from '../database';
import type { GameQueryDto } from '../common/dto';

const GAME_FIELDS = `g.steam_appid AS "steamAppid", g.name, g.is_released AS "isReleased",
  to_char(g.release_date, 'YYYY-MM-DD') AS "releaseDate", g.is_free AS "isFree",
  g.source_price AS "sourcePrice", g.source_price_currency AS "sourcePriceCurrency",
  g.price_status AS "priceStatus", s.total_reviews AS "totalReviews",
  s.positive_percentage AS "positivePercentage"`;

@Injectable()
export class GamesService {
  constructor(private readonly db: Database) {}
  async exists(appid: number): Promise<void> {
    const rows = await this.db.query('SELECT steam_appid FROM steam_forum.games WHERE steam_appid = $1', [appid]);
    if (!rows[0]) throw new NotFoundException('游戏不存在');
  }
  async filters(): Promise<Filters> {
    const [genres, platforms] = await Promise.all([
      this.db.query<{ id: number; name: string }>('SELECT id::integer, name FROM steam_forum.genres ORDER BY name'),
      this.db.query<{ id: number; name: string }>('SELECT id::integer, name FROM steam_forum.platforms ORDER BY name'),
    ]);
    return { genres, platforms };
  }
  async list(input: GameQueryDto): Promise<Page<Game>> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
    if (input.search !== undefined) {
      const literal = input.search.replace(/[\\%_]/g, '\\$&');
      conditions.push(`g.name ILIKE ${bind(`%${literal}%`)} ESCAPE E'\\\\'`);
    }
    for (const genre of new Set(input.genre)) {
      conditions.push(`EXISTS (SELECT 1 FROM steam_forum.game_genres x WHERE x.steam_appid=g.steam_appid AND x.genre_id=${bind(genre)})`);
    }
    if (input.platform !== undefined) conditions.push(`EXISTS (SELECT 1 FROM steam_forum.game_platforms x WHERE x.steam_appid=g.steam_appid AND x.platform_id=${bind(input.platform)})`);
    if (input.free !== undefined) conditions.push(`g.is_free=${bind(input.free)}`);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const from = `FROM steam_forum.games g JOIN steam_forum.game_steam_review_stats s ON s.steam_appid=g.steam_appid ${where}`;
    const [count] = await this.db.query<{ total: number }>(`SELECT count(*)::integer AS total ${from}`, values);
    const order = { reviews: 's.total_reviews DESC', positive: 's.positive_percentage DESC NULLS LAST', release: 'g.release_date DESC NULLS LAST' }[input.sort];
    // Select IDs first. Fetch display fields only for the requested page.
    const items = await this.db.query<Game>(`WITH page_keys AS MATERIALIZED (
      SELECT g.steam_appid ${from}
      ORDER BY ${order}, g.steam_appid ASC LIMIT ${bind(input.limit)} OFFSET ${bind((input.page - 1) * input.limit)}
    ) SELECT ${GAME_FIELDS}
      FROM page_keys p JOIN steam_forum.games g ON g.steam_appid=p.steam_appid
      JOIN steam_forum.game_steam_review_stats s ON s.steam_appid=p.steam_appid
      ORDER BY ${order}, g.steam_appid ASC`, values);
    return { items, total: count!.total, page: input.page, limit: input.limit };
  }
  async detail(appid: number): Promise<GameDetail> {
    const rows = await this.db.query<GameDetail>(`SELECT ${GAME_FIELDS},
      g.achievement_count AS "achievementCount", g.metacritic_score AS "metacriticScore",
      g.dlc_count AS "dlcCount", g.steam_store_available AS "steamStoreAvailable",
      s.positive_reviews AS "positiveReviews", s.negative_reviews AS "negativeReviews",
      s.review_score_description AS "reviewScoreDescription",
      ARRAY(SELECT c.name FROM steam_forum.game_companies x JOIN steam_forum.companies c ON c.id=x.company_id WHERE x.steam_appid=g.steam_appid AND x.role='developer' ORDER BY c.name) AS developers,
      ARRAY(SELECT c.name FROM steam_forum.game_companies x JOIN steam_forum.companies c ON c.id=x.company_id WHERE x.steam_appid=g.steam_appid AND x.role='publisher' ORDER BY c.name) AS publishers,
      ARRAY(SELECT d.name FROM steam_forum.game_genres x JOIN steam_forum.genres d ON d.id=x.genre_id WHERE x.steam_appid=g.steam_appid ORDER BY d.name) AS genres,
      ARRAY(SELECT d.name FROM steam_forum.game_categories x JOIN steam_forum.categories d ON d.id=x.category_id WHERE x.steam_appid=g.steam_appid ORDER BY d.name) AS categories,
      ARRAY(SELECT d.name FROM steam_forum.game_platforms x JOIN steam_forum.platforms d ON d.id=x.platform_id WHERE x.steam_appid=g.steam_appid ORDER BY d.name) AS platforms,
      ARRAY(SELECT json_build_object('name', d.name, 'votes', x.vote_count) FROM steam_forum.game_tags x JOIN steam_forum.tags d ON d.id=x.tag_id WHERE x.steam_appid=g.steam_appid ORDER BY d.name) AS tags,
      (SELECT json_build_object('text', r.review_text, 'sourceFile', b.source_file)
        FROM steam_forum.game_source_reviews r JOIN steam_forum.import_batches b ON b.id=r.import_batch_id
        WHERE r.steam_appid=g.steam_appid ORDER BY b.imported_at DESC, b.id DESC LIMIT 1) AS "sourceReview"
      FROM steam_forum.games g JOIN steam_forum.game_steam_review_stats s ON s.steam_appid=g.steam_appid
      WHERE g.steam_appid=$1`, [appid]);
    if (!rows[0]) throw new NotFoundException('游戏不存在');
    return rows[0];
  }
}
