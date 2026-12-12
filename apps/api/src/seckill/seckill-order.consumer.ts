import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { CONFIG, type AppConfig } from '../config';
import { Database } from '../database';
import { RedisLockService } from '../redis/redis-lock.service';
import { RedisService } from '../redis/redis.service';
import { seckillRedisKeys, type SeckillRedisKeys } from './seckill.constants';

export interface SeckillOrderMessage {
  orderId: string;
  campaignId: string;
  userId: string;
  code: string;
}

type StreamReadBatch = [string, [string, string[]][]][];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseStreamFields(rawFields: string[]): SeckillOrderMessage {
  const fields: Record<string, string> = {};
  for (let index = 0; index + 1 < rawFields.length; index += 2) {
    const key = rawFields[index];
    const value = rawFields[index + 1];
    if (key !== undefined && value !== undefined) fields[key] = value;
  }
  if (!fields.orderId || !fields.campaignId || !fields.userId || !fields.code) {
    throw new Error(`Malformed seckill order stream message: ${JSON.stringify(fields)}`);
  }
  return {
    orderId: fields.orderId,
    campaignId: fields.campaignId,
    userId: fields.userId,
    code: fields.code,
  };
}

@Injectable()
export class SeckillOrderConsumer implements OnModuleDestroy {
  private readonly keys: SeckillRedisKeys;
  private readonly consumerName = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
  private readonly logger = new Logger(SeckillOrderConsumer.name);
  private blockingClient: Redis | null = null;
  private running = false;
  private loopPromise: Promise<void> | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly lock: RedisLockService,
    private readonly db: Database,
    @Inject(CONFIG) config: AppConfig,
  ) {
    this.keys = seckillRedisKeys(config.databaseUrl);
  }

  getConsumerName(): string {
    return this.consumerName;
  }

  async ensureStarted(): Promise<void> {
    await this.redis.xgroupCreate(this.keys.stream, this.keys.group, '0');
    if (this.running) return;
    this.running = true;
    const client = this.redis.createBlockingClient();
    this.blockingClient = client;
    await client.connect();
    this.loopPromise = this.runLoop(client);
  }

  async stop(): Promise<void> {
    if (!this.running && !this.loopPromise) return;
    this.running = false;
    const client = this.blockingClient;
    this.blockingClient = null;
    if (client) this.redis.releaseBlockingClient(client);
    const loop = this.loopPromise;
    this.loopPromise = null;
    if (loop) await loop;
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  /**
   * Processes pending (delivered but unacknowledged) entries for this consumer.
   * Mirrors Heima Dianping's handlePendingList recovery path.
   */
  async processPendingOnce(client?: Redis): Promise<number> {
    const reader = client ?? this.blockingClient;
    let ownedClient: Redis | null = null;
    const activeReader = reader ?? (() => {
      ownedClient = this.redis.createBlockingClient();
      return ownedClient;
    })();
    if (ownedClient) await activeReader.connect();
    let processed = 0;
    try {
      while (true) {
        const result = await activeReader.xreadgroup(
          'GROUP',
          this.keys.group,
          this.consumerName,
          'COUNT',
          10,
          'STREAMS',
          this.keys.stream,
          '0',
        ) as StreamReadBatch | null;
        const entries = result?.[0]?.[1] ?? [];
        if (entries.length === 0) break;
        for (const [messageId, rawFields] of entries) {
          await this.handleEntry(messageId, rawFields);
          processed += 1;
        }
      }
      return processed;
    } finally {
      if (ownedClient) this.redis.releaseBlockingClient(ownedClient);
    }
  }

  async drain(timeoutMs = 5000): Promise<void> {
    await this.ensureStarted();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const info = await this.redis.xinfoGroup(this.keys.stream, this.keys.group);
      if (!info) return;
      const streamLength = await this.redis.xlen(this.keys.stream);
      const unreadDone = info.lag !== null
        ? info.lag === 0
        : info.entriesRead !== null && info.entriesRead >= streamLength;
      if (info.pending === 0 && unreadDone) return;
      await sleep(25);
    }
    const info = await this.redis.xinfoGroup(this.keys.stream, this.keys.group);
    throw new Error(`Timed out waiting for seckill stream drain: ${JSON.stringify(info)}`);
  }

  private async runLoop(client: Redis): Promise<void> {
    while (this.running) {
      try {
        await this.processPendingOnce(client);
        if (!this.running) break;
        const result = await client.xreadgroup(
          'GROUP',
          this.keys.group,
          this.consumerName,
          'COUNT',
          10,
          'BLOCK',
          500,
          'STREAMS',
          this.keys.stream,
          '>',
        ) as StreamReadBatch | null;
        const entries = result?.[0]?.[1] ?? [];
        for (const [messageId, rawFields] of entries) {
          await this.handleEntry(messageId, rawFields);
        }
      } catch (error: unknown) {
        if (!this.running) break;
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('Connection is closed')) break;
        if (message.includes('NOGROUP')) {
          await this.redis.xgroupCreate(this.keys.stream, this.keys.group, '0');
          continue;
        }
        this.logger.error(`Seckill stream consumer error: ${message}`);
        await sleep(100);
      }
    }
  }

  private async handleEntry(messageId: string, rawFields: string[]): Promise<void> {
    const order = parseStreamFields(rawFields);
    const lockKey = `${this.keys.persistLockPrefix}:${order.userId}`;
    const handle = await this.lock.acquire(lockKey, { ttlMs: 10_000, renew: true });
    if (!handle) {
      throw new Error(`Could not acquire persistence lock ${lockKey} for order ${order.orderId}`);
    }
    try {
      await this.db.transaction(async (query) => {
        await query(
          `UPDATE steam_forum.seckill_codes
           SET claimed_by = $2, claimed_at = CURRENT_TIMESTAMP
           WHERE campaign_id = $1 AND code = $3 AND claimed_by IS NULL`,
          [order.campaignId, order.userId, order.code],
        );
        await query(
          `INSERT INTO steam_forum.seckill_orders (id, campaign_id, user_id, code)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          [order.orderId, order.campaignId, order.userId, order.code],
        );
      });
      await this.redis.xack(this.keys.stream, this.keys.group, messageId);
    } finally {
      await handle.release();
    }
  }
}
