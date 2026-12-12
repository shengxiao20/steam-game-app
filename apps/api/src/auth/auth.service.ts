import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { User } from '@steam-forum/contracts';
import { CONFIG, type AppConfig } from '../config';
import { Database } from '../database';
import { sessionRedisKey } from '../redis/redis.constants';
import { RedisService } from '../redis/redis.service';
import { hashPassword, verifyPassword } from './password';
import type { CredentialsDto } from '../common/dto';

export const SESSION_COOKIE = 'steam_forum_session';
export const SESSION_TTL_SECONDS = 30 * 60;
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export interface AuthenticatedSession { user: User; token: string }

const CREATE_SESSION_SCRIPT = `
redis.call('HSET', KEYS[1], 'id', ARGV[1], 'username', ARGV[2], 'role', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1
`;

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function readTokenHash(token: unknown): string | null {
  if (token === undefined) return null;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new UnauthorizedException('登录会话无效');
  }
  return tokenHash(token);
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Database,
    private readonly redis: RedisService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private sessionKey(hash: string): string {
    return sessionRedisKey(this.config.databaseUrl, hash);
  }

  private async startSession(user: User, previousHash: string | null): Promise<AuthenticatedSession> {
    const token = randomBytes(32).toString('hex');
    const hash = tokenHash(token);
    await this.redis.eval(
      CREATE_SESSION_SCRIPT,
      [this.sessionKey(hash)],
      [user.id, user.username, user.role, String(SESSION_TTL_SECONDS)],
    );
    if (previousHash !== null) {
      await this.redis.deleteKeys([this.sessionKey(previousHash)]);
    }
    return { user, token };
  }

  async register(input: CredentialsDto, previousToken: unknown): Promise<AuthenticatedSession> {
    const previousHash = readTokenHash(previousToken);
    const passwordHash = await hashPassword(input.password);
    const user = await this.db.transaction(async (query) => {
      const rows = await query<User>(
        `INSERT INTO steam_forum.users(id, username, password_hash)
         VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING RETURNING id, username, role`,
        [randomUUID(), input.username.toLowerCase(), passwordHash],
      );
      if (!rows[0]) throw new ConflictException('用户名已被使用');
      return rows[0];
    });
    return this.startSession(user, previousHash);
  }

  async login(input: CredentialsDto, previousToken: unknown): Promise<AuthenticatedSession> {
    const previousHash = readTokenHash(previousToken);
    const rows = await this.db.query<User & { passwordHash: string }>(
      `SELECT id, username, role, password_hash AS "passwordHash" FROM steam_forum.users WHERE username = $1`,
      [input.username.toLowerCase()],
    );
    const user = rows[0];
    if (!user) {
      // Perform the same expensive operation without disclosing whether the username exists.
      await hashPassword(input.password);
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (!await verifyPassword(input.password, user.passwordHash)) {
      throw new UnauthorizedException('用户名或密码错误');
    }
    const publicUser: User = { id: user.id, username: user.username, role: user.role };
    return this.startSession(publicUser, previousHash);
  }

  async refreshAndResolveUser(token: unknown): Promise<User | null> {
    const hash = readTokenHash(token);
    if (hash === null) return null;
    const key = this.sessionKey(hash);
    const fields = await this.redis.hgetall(key);
    if (!fields.id || !fields.username || (fields.role !== 'user' && fields.role !== 'admin')) {
      return null;
    }
    await this.redis.expire(key, SESSION_TTL_SECONDS);
    return { id: fields.id, username: fields.username, role: fields.role };
  }

  async currentUser(token: unknown): Promise<User | null> {
    return this.refreshAndResolveUser(token);
  }

  async revoke(token: unknown): Promise<void> {
    const hash = readTokenHash(token);
    if (hash !== null) {
      await this.redis.deleteKeys([this.sessionKey(hash)]);
    }
  }
}
