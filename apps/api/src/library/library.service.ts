import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Game, LibraryInput, LibraryPage, LibraryRecord, LibraryStats } from '@steam-forum/contracts';
import { Database, type QueryExecutor } from '../database';
import { GAME_FIELDS, GamesService } from '../games/games.service';
import type { LibraryQueryDto } from './library.dto';

const fields = `l.library_status AS status, l.play_status AS progress,
  coalesce(l.is_favorite,false) AS favorite, coalesce(l.personal_note,'') AS note,
  coalesce(l.version,0)::text AS version, l.completed_at AS "completedAt",
  r.rating, h.last_viewed_at AS "lastViewedAt", h.view_count AS "viewCount"`;
const joins = `LEFT JOIN steam_forum.user_games l ON l.user_id=$1 AND l.steam_appid=g.steam_appid
  LEFT JOIN steam_forum.user_ratings r ON r.user_id=$1 AND r.steam_appid=g.steam_appid
  LEFT JOIN steam_forum.user_game_history h ON h.user_id=$1 AND h.steam_appid=g.steam_appid`;

@Injectable()
export class LibraryService {
  constructor(private readonly db: Database, private readonly games: GamesService) {}

  async lookup(user: string, ids: number[], query: QueryExecutor = this.db.query.bind(this.db)) {
    if (ids.some(id => id > 2147483647)) throw new BadRequestException('无效游戏编号');
    const rows = await query<LibraryRecord>(`SELECT g.steam_appid AS "steamAppid", ${fields}
      FROM steam_forum.games g ${joins} WHERE g.steam_appid=ANY($2::integer[])`, [user, ids]);
    if (rows.length !== new Set(ids).size) throw new NotFoundException('游戏不存在');
    return rows;
  }

  async list(user: string, input: LibraryQueryDto): Promise<LibraryPage> {
    const values: unknown[] = [user];
    const bind = (v: unknown) => '$' + values.push(v);
    const { tab, page, limit, sort } = input;
    const where = [tab === 'favorite' ? 'l.is_favorite' : tab === 'history' ? 'h.user_id IS NOT NULL'
      : tab === 'rated' ? 'r.user_id IS NOT NULL' : `l.library_status=${bind(tab)}`];
    if (input.progress) where.push(`l.play_status=${bind(input.progress)}`);
    if (input.search) where.push(`strpos(lower(g.name),lower(${bind(input.search.trim())}))>0`);
    if (input.platform) where.push(`EXISTS (SELECT 1 FROM steam_forum.game_platforms p
      WHERE p.steam_appid=g.steam_appid AND p.platform_id=${bind(input.platform)})`);
    if (input.genre) {
      const group = (await this.games.filters()).genres.find(g => g.id === input.genre);
      where.push(`EXISTS (SELECT 1 FROM steam_forum.game_genres x
        WHERE x.steam_appid=g.steam_appid AND x.genre_id=ANY(${bind(group?.ids ?? [input.genre])}::integer[]))`);
    }
    const order = sort === 'rating' ? 'r.rating' : sort === 'positive' ? 's.positive_percentage'
      : sort === 'added' ? 'coalesce(l.created_at,r.created_at,h.first_viewed_at)'
      : tab === 'history' ? 'h.last_viewed_at' : tab === 'rated' ? 'r.updated_at' : 'l.updated_at';
    const from = `FROM steam_forum.games g JOIN steam_forum.game_steam_review_stats s USING (steam_appid)
      ${joins} WHERE ${where.join(' AND ')}`;
    return this.db.transaction(async query => {
      await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const [stats] = await query<LibraryStats>(`SELECT
        count(*) FILTER (WHERE library_status='owned')::int AS owned,
        count(*) FILTER (WHERE play_status='playing')::int AS playing,
        count(*) FILTER (WHERE play_status='completed')::int AS completed,
        count(*) FILTER (WHERE library_status='wishlist')::int AS wishlist,
        count(*) FILTER (WHERE is_favorite)::int AS favorite
        FROM steam_forum.user_games WHERE user_id=$1`, [user]);
      const [count] = await query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, values);
      const items = await query<Game & LibraryRecord>(`SELECT ${GAME_FIELDS}, ${fields} ${from}
        ORDER BY ${order} DESC NULLS LAST, g.steam_appid LIMIT ${bind(limit)} OFFSET ${bind((page-1)*limit)}`, values);
      return { items, total: count!.total, page, limit, stats: stats! };
    });
  }

  // The user row serializes writes. A failed revision check rolls back the cache version too.
  private async revise(query: QueryExecutor, user: string, id: number, expected: string) {
    const [next] = await query<{ version: string }>(`UPDATE steam_forum.users SET library_version=library_version+1
      WHERE id=$1 RETURNING library_version::text AS version`, [user]);
    const current = (await this.lookup(user, [id], query))[0]!;
    if (current.version !== expected) throw new ConflictException('记录已在其他页面修改，请刷新后重试');
    return { current, version: next!.version };
  }

  save(user: string, id: number, input: LibraryInput, existing = false) {
    return this.db.transaction(async query => {
      const { current, version } = await this.revise(query, user, id, input.version);
      if (existing && !current.status) throw new NotFoundException('尚未加入游戏库');
      const status = input.status ?? current.status;
      if (!status || (status !== 'owned' && (input.progress || input.rating != null)))
        throw new BadRequestException('请先加入已拥有的游戏再设置进度或评分');
      if (status === 'ignored' && input.favorite) throw new BadRequestException('不能收藏已忽略的游戏');
      const progress = status === 'owned' ? input.progress ?? current.progress ?? 'backlog' : null;
      const favorite = status !== 'ignored' && (input.favorite ?? current.favorite);
      await query(`INSERT INTO steam_forum.user_games AS old
        (user_id,steam_appid,library_status,play_status,is_favorite,personal_note,version,completed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $4='completed' THEN now() END)
        ON CONFLICT (user_id,steam_appid) DO UPDATE SET
        library_status=excluded.library_status, play_status=excluded.play_status,
        is_favorite=excluded.is_favorite, personal_note=excluded.personal_note,
        version=excluded.version, updated_at=now(),
        completed_at=CASE WHEN excluded.play_status='completed' THEN coalesce(old.completed_at,now()) END`,
        [user, id, status, progress, favorite, input.note ?? current.note, version]);
      if (input.rating === null) await query('DELETE FROM steam_forum.user_ratings WHERE user_id=$1 AND steam_appid=$2', [user, id]);
      else if (input.rating !== undefined) await query(`INSERT INTO steam_forum.user_ratings(user_id,steam_appid,rating)
        VALUES ($1,$2,$3) ON CONFLICT (user_id,steam_appid) DO UPDATE SET rating=excluded.rating,updated_at=now()`,
        [user, id, input.rating]);
      return (await this.lookup(user, [id], query))[0];
    });
  }

  remove(user: string, id: number, expected: string, ratingOnly = false) {
    return this.db.transaction(async query => {
      const { current, version } = await this.revise(query, user, id, expected);
      if (ratingOnly) {
        await query('DELETE FROM steam_forum.user_ratings WHERE user_id=$1 AND steam_appid=$2', [user, id]);
        await query('UPDATE steam_forum.user_games SET version=$3,updated_at=now() WHERE user_id=$1 AND steam_appid=$2', [user, id, version]);
      } else {
        if (!current.status) throw new NotFoundException('游戏记录不存在');
        await query('DELETE FROM steam_forum.user_games WHERE user_id=$1 AND steam_appid=$2', [user, id]);
      }
      return (await this.lookup(user, [id], query))[0];
    });
  }

  async history(user: string, id?: number) {
    if (id) await this.games.exists(id);
    return this.db.transaction(async query => {
      await query('SELECT id FROM steam_forum.users WHERE id=$1 FOR UPDATE', [user]);
      const changed = id ? await query(`INSERT INTO steam_forum.user_game_history AS h(user_id,steam_appid)
        VALUES ($1,$2) ON CONFLICT (user_id,steam_appid) DO UPDATE SET
        view_count=h.view_count+1,last_viewed_at=now()
        WHERE h.last_viewed_at < now()-interval '5 minutes' RETURNING 1`, [user, id])
        : await query('DELETE FROM steam_forum.user_game_history WHERE user_id=$1 RETURNING 1', [user]);
      if (changed.length) await query('UPDATE steam_forum.users SET library_version=library_version+1 WHERE id=$1', [user]);
      return { changed: changed.length };
    });
  }
}
