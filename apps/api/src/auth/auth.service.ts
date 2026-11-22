import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { User } from '@steam-forum/contracts';
import { Database, type QueryExecutor } from '../database';
import { hashPassword, verifyPassword } from './password';
import type { CredentialsDto } from '../common/dto';

export const SESSION_COOKIE = 'steam_forum_session';
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
export interface AuthenticatedSession { user: User; token: string }
function tokenHash(token: string) { return createHash('sha256').update(token).digest('hex'); }
function readTokenHash(token: unknown): string | null {
  if (token === undefined) return null;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new UnauthorizedException('登录会话无效');
  return tokenHash(token);
}

@Injectable()
export class AuthService {
  constructor(private readonly db: Database) {}
  private async startSession(query: QueryExecutor, user: User, previousHash: string | null): Promise<AuthenticatedSession> {
    const token = randomBytes(32).toString('hex');
    if (previousHash !== null) await query('DELETE FROM steam_forum.sessions WHERE token_hash=$1', [previousHash]);
    await query(`INSERT INTO steam_forum.sessions(token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
      [tokenHash(token), user.id, new Date(Date.now() + SESSION_MAX_AGE)]);
    return { user, token };
  }
  async register(input: CredentialsDto, previousToken: unknown): Promise<AuthenticatedSession> {
    const previousHash = readTokenHash(previousToken);
    const passwordHash = await hashPassword(input.password);
    return this.db.transaction(async (query) => {
      const rows = await query<User>(`INSERT INTO steam_forum.users(id, username, password_hash)
        VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING RETURNING id, username, role`,
        [randomUUID(), input.username.toLowerCase(), passwordHash]);
      if (!rows[0]) throw new ConflictException('用户名已被使用');
      return this.startSession(query, rows[0], previousHash);
    });
  }
  async login(input: CredentialsDto, previousToken: unknown): Promise<AuthenticatedSession> {
    const previousHash = readTokenHash(previousToken);
    const rows = await this.db.query<User & { passwordHash: string }>(
      `SELECT id, username, role, password_hash AS "passwordHash" FROM steam_forum.users WHERE username = $1`,
      [input.username.toLowerCase()]);
    const user = rows[0];
    if (!user) {
      // Perform the same expensive operation without disclosing whether the username exists.
      await hashPassword(input.password);
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (!await verifyPassword(input.password, user.passwordHash)) throw new UnauthorizedException('用户名或密码错误');
    const publicUser: User = { id: user.id, username: user.username, role: user.role };
    return this.db.transaction((query) => this.startSession(query, publicUser, previousHash));
  }
  async currentUser(token: unknown): Promise<User | null> {
    const hash = readTokenHash(token);
    if (hash === null) return null; // The session endpoint explicitly supports guests.
    const rows = await this.db.query<User>(`SELECT u.id, u.username, u.role FROM steam_forum.sessions s
      JOIN steam_forum.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()`, [hash]);
    return rows[0] ?? null; // Expired and revoked sessions represent a signed-out user.
  }
  async revoke(token: unknown): Promise<void> {
    const hash = readTokenHash(token);
    if (hash !== null) await this.db.query('DELETE FROM steam_forum.sessions WHERE token_hash=$1', [hash]);
  }
}
