import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Page, Reply, Thread, ThreadSummary, User } from '@steam-forum/contracts';
import { Database } from '../database';
import { GamesService } from '../games/games.service';
import type { PaginationDto, ReplyDto, ThreadDto } from '../common/dto';

const THREAD_FIELDS = `t.id, t.steam_appid AS "steamAppid", t.title,
  json_build_object('id',u.id,'username',u.username) AS author,
  t.created_at AS "createdAt", t.updated_at AS "updatedAt",
  (SELECT count(*)::integer FROM steam_forum.replies r WHERE r.thread_id=t.id AND r.deleted_at IS NULL AND r.hidden_at IS NULL) AS "replyCount"`;
const REPLY_FIELDS = `r.id, r.thread_id AS "threadId", r.body,
  json_build_object('id',u.id,'username',u.username) AS author,
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;
const VISIBLE_THREAD = 't.deleted_at IS NULL AND t.hidden_at IS NULL';
const VISIBLE_REPLY = 'r.deleted_at IS NULL AND r.hidden_at IS NULL';

@Injectable()
export class ForumService {
  constructor(private readonly db: Database, private readonly games: GamesService) {}
  async listThreads(appid: number, input: PaginationDto): Promise<Page<ThreadSummary>> {
    await this.games.exists(appid);
    const [count] = await this.db.query<{ total: number }>(`SELECT count(*)::integer AS total FROM steam_forum.threads t WHERE t.steam_appid=$1 AND ${VISIBLE_THREAD}`, [appid]);
    const items = await this.db.query<ThreadSummary>(`SELECT ${THREAD_FIELDS} FROM steam_forum.threads t JOIN steam_forum.users u ON u.id=t.author_id
      WHERE t.steam_appid=$1 AND ${VISIBLE_THREAD} ORDER BY t.created_at DESC, t.id DESC LIMIT $2 OFFSET $3`,
      [appid, input.limit, (input.page - 1) * input.limit]);
    return { items, total: count!.total, page: input.page, limit: input.limit };
  }
  async thread(id: string): Promise<Thread> {
    const rows = await this.db.query<Thread>(`SELECT ${THREAD_FIELDS}, t.body, g.name AS "gameName"
      FROM steam_forum.threads t JOIN steam_forum.users u ON u.id=t.author_id JOIN steam_forum.games g ON g.steam_appid=t.steam_appid
      WHERE t.id=$1 AND ${VISIBLE_THREAD}`, [id]);
    if (!rows[0]) throw new NotFoundException('主题不存在或已不可见');
    return rows[0];
  }
  async createThread(appid: number, input: ThreadDto, user: User): Promise<Thread> {
    const rows = await this.db.query<{ id: string }>(`INSERT INTO steam_forum.threads(id, steam_appid, author_id, title, body)
      SELECT $1, steam_appid, $3, $4, $5 FROM steam_forum.games WHERE steam_appid=$2 RETURNING id`,
      [randomUUID(), appid, user.id, input.title, input.body]);
    if (!rows[0]) throw new NotFoundException('游戏不存在');
    return this.thread(rows[0].id);
  }
  private assertOwner(authorId: string, user: User): void {
    if (authorId !== user.id) throw new ForbiddenException('只能修改自己的内容');
  }
  async editThread(id: string, input: ThreadDto, user: User): Promise<Thread> {
    this.assertOwner((await this.thread(id)).author.id, user);
    const rows = await this.db.query(`UPDATE steam_forum.threads SET title=$2, body=$3, updated_at=now()
      WHERE id=$1 AND author_id=$4 AND deleted_at IS NULL AND hidden_at IS NULL RETURNING id`, [id, input.title, input.body, user.id]);
    if (!rows[0]) throw new NotFoundException('主题已不可见');
    return this.thread(id);
  }
  async removeThread(id: string, user: User): Promise<void> {
    this.assertOwner((await this.thread(id)).author.id, user);
    const rows = await this.db.query(`UPDATE steam_forum.threads SET deleted_at=now(), updated_at=now()
      WHERE id=$1 AND author_id=$2 AND deleted_at IS NULL AND hidden_at IS NULL RETURNING id`, [id, user.id]);
    if (!rows[0]) throw new NotFoundException('主题已不可见');
  }
  async hideThread(id: string): Promise<void> {
    const rows = await this.db.query(`UPDATE steam_forum.threads SET hidden_at=now(), updated_at=now()
      WHERE id=$1 AND deleted_at IS NULL AND hidden_at IS NULL RETURNING id`, [id]);
    if (!rows[0]) throw new NotFoundException('主题已不可见');
  }
  async listReplies(threadId: string, input: PaginationDto): Promise<Page<Reply>> {
    await this.thread(threadId);
    const [count] = await this.db.query<{ total: number }>(`SELECT count(*)::integer AS total FROM steam_forum.replies r WHERE r.thread_id=$1 AND ${VISIBLE_REPLY}`, [threadId]);
    const items = await this.db.query<Reply>(`SELECT ${REPLY_FIELDS} FROM steam_forum.replies r JOIN steam_forum.users u ON u.id=r.author_id
      WHERE r.thread_id=$1 AND ${VISIBLE_REPLY} ORDER BY r.created_at ASC, r.id ASC LIMIT $2 OFFSET $3`,
      [threadId, input.limit, (input.page - 1) * input.limit]);
    return { items, total: count!.total, page: input.page, limit: input.limit };
  }
  private async reply(id: string): Promise<Reply> {
    const rows = await this.db.query<Reply>(`SELECT ${REPLY_FIELDS} FROM steam_forum.replies r
      JOIN steam_forum.users u ON u.id=r.author_id JOIN steam_forum.threads t ON t.id=r.thread_id
      WHERE r.id=$1 AND ${VISIBLE_REPLY} AND ${VISIBLE_THREAD}`, [id]);
    if (!rows[0]) throw new NotFoundException('回复不存在或已不可见');
    return rows[0];
  }
  async createReply(threadId: string, input: ReplyDto, user: User): Promise<Reply> {
    const rows = await this.db.query<{ id: string }>(`INSERT INTO steam_forum.replies(id, thread_id, author_id, body)
      SELECT $1, t.id, $3, $4 FROM steam_forum.threads t WHERE t.id=$2 AND ${VISIBLE_THREAD} RETURNING id`,
      [randomUUID(), threadId, user.id, input.body]);
    if (!rows[0]) throw new NotFoundException('主题不存在或已不可见');
    return this.reply(rows[0].id);
  }
  async editReply(id: string, input: ReplyDto, user: User): Promise<Reply> {
    const reply = await this.reply(id);
    this.assertOwner(reply.author.id, user);
    const rows = await this.db.query(`UPDATE steam_forum.replies r SET body=$2, updated_at=now()
      FROM steam_forum.threads t WHERE r.id=$1 AND r.author_id=$3 AND t.id=r.thread_id AND ${VISIBLE_REPLY} AND ${VISIBLE_THREAD} RETURNING r.id`,
      [id, input.body, user.id]);
    if (!rows[0]) throw new NotFoundException('回复已不可见');
    return this.reply(id);
  }
  async removeReply(id: string, user: User): Promise<void> {
    this.assertOwner((await this.reply(id)).author.id, user);
    const rows = await this.db.query(`UPDATE steam_forum.replies r SET deleted_at=now(), updated_at=now()
      FROM steam_forum.threads t WHERE r.id=$1 AND r.author_id=$2 AND t.id=r.thread_id AND ${VISIBLE_REPLY} AND ${VISIBLE_THREAD} RETURNING r.id`, [id, user.id]);
    if (!rows[0]) throw new NotFoundException('回复已不可见');
  }
  async hideReply(id: string): Promise<void> {
    const rows = await this.db.query(`UPDATE steam_forum.replies r SET hidden_at=now(), updated_at=now()
      FROM steam_forum.threads t WHERE r.id=$1 AND t.id=r.thread_id AND ${VISIBLE_REPLY} AND ${VISIBLE_THREAD} RETURNING r.id`, [id]);
    if (!rows[0]) throw new NotFoundException('回复已不可见');
  }
}
