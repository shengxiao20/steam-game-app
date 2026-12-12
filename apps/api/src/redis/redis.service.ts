import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { CONFIG, type AppConfig } from '../config';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;
  private readonly blockingClients = new Set<Redis>();
  private readonly logger = new Logger(RedisService.name);
  private connecting: Promise<void> | null = null;

  constructor(@Inject(CONFIG) private readonly config: AppConfig) {
    this.client = new Redis(config.redisUrl, {
      lazyConnect: true,
      connectTimeout: 5000,
      maxRetriesPerRequest: 1,
    });
    this.client.on('error', (error) => this.logger.error(error.message));
  }

  async ping(): Promise<string> {
    await this.connect();
    return this.client.ping();
  }

  async get(key: string): Promise<string | null> {
    await this.connect();
    return this.client.get(key);
  }

  async set(key: string, value: string): Promise<'OK'> {
    await this.connect();
    return this.client.set(key, value);
  }

  async setEx(key: string, ttlSeconds: number, value: string): Promise<'OK'> {
    await this.connect();
    return this.client.set(key, value, 'EX', ttlSeconds);
  }

  async setNxPx(key: string, value: string, ttlMs: number): Promise<boolean> {
    await this.connect();
    const result = await this.client.set(key, value, 'PX', ttlMs, 'NX');
    return result === 'OK';
  }

  async expire(key: string, ttlSeconds: number): Promise<number> {
    await this.connect();
    return this.client.expire(key, ttlSeconds);
  }

  async ttl(key: string): Promise<number> {
    await this.connect();
    return this.client.ttl(key);
  }

  async pttl(key: string): Promise<number> {
    await this.connect();
    return this.client.pttl(key);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    await this.connect();
    return this.client.hgetall(key);
  }

  async hset(key: string, fields: Record<string, string>): Promise<number> {
    await this.connect();
    return this.client.hset(key, fields);
  }

  async incr(key: string): Promise<number> {
    await this.connect();
    return this.client.incr(key);
  }

  async eval(script: string, keys: string[], args: string[] = []): Promise<unknown> {
    await this.connect();
    return this.client.eval(script, keys.length, ...keys, ...args);
  }

  async deleteKeys(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    await this.connect();
    return this.client.del(...keys);
  }

  async deleteByPattern(pattern: string): Promise<number> {
    await this.connect();
    let cursor = '0';
    let deleted = 0;
    do {
      const [nextCursor, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = nextCursor;
      if (keys.length > 0) deleted += await this.client.del(...keys);
    } while (cursor !== '0');
    return deleted;
  }

  async xgroupCreate(stream: string, group: string, id = '0'): Promise<boolean> {
    await this.connect();
    try {
      await this.client.xgroup('CREATE', stream, group, id, 'MKSTREAM');
      return true;
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('BUSYGROUP')) return false;
      throw error;
    }
  }

  async xack(stream: string, group: string, ...ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    await this.connect();
    return this.client.xack(stream, group, ...ids);
  }

  async xlen(stream: string): Promise<number> {
    await this.connect();
    return this.client.xlen(stream);
  }

  async xpendingSummary(stream: string, group: string): Promise<number> {
    await this.connect();
    const summary = await this.client.xpending(stream, group) as unknown[];
    return Number(summary[0] ?? 0);
  }

  async xinfoGroup(stream: string, group: string): Promise<{ pending: number; lag: number | null; entriesRead: number | null } | null> {
    await this.connect();
    try {
      const groups = await this.client.xinfo('GROUPS', stream) as unknown[][];
      for (const entry of groups) {
        const map = new Map<string, unknown>();
        for (let index = 0; index + 1 < entry.length; index += 2) {
          map.set(String(entry[index]), entry[index + 1]);
        }
        if (map.get('name') === group) {
          const lagRaw = map.get('lag');
          const entriesReadRaw = map.get('entries-read');
          return {
            pending: Number(map.get('pending') ?? 0),
            lag: lagRaw === null || lagRaw === undefined ? null : Number(lagRaw),
            entriesRead: entriesReadRaw === null || entriesReadRaw === undefined ? null : Number(entriesReadRaw),
          };
        }
      }
      return null;
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('no such key')) return null;
      throw error;
    }
  }

  createBlockingClient(): Redis {
    const duplicate = new Redis(this.config.redisUrl, {
      lazyConnect: true,
      connectTimeout: 5000,
      maxRetriesPerRequest: null,
    });
    duplicate.on('error', (error) => {
      if (!error.message.includes('Connection is closed')) this.logger.error(error.message);
    });
    this.blockingClients.add(duplicate);
    return duplicate;
  }

  releaseBlockingClient(client: Redis): void {
    this.blockingClients.delete(client);
    client.disconnect();
  }

  async onModuleDestroy(): Promise<void> {
    for (const blocking of this.blockingClients) blocking.disconnect();
    this.blockingClients.clear();
    this.client.disconnect();
  }

  private async connect(): Promise<void> {
    if (this.client.status === 'ready') return;
    if (!this.connecting) this.connecting = this.client.connect();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }
}
