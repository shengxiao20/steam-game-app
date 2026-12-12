import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { redisKeyNamespace } from './redis.constants';
import { RedisService } from './redis.service';

// 2025-01-01T00:00:00Z in Unix seconds.
export const ID_EPOCH_SECONDS = 1735689600n;
const SEQUENCE_BITS = 32n;
const SEQUENCE_MASK = (1n << SEQUENCE_BITS) - 1n;
const DAILY_KEY_TTL_SECONDS = 2 * 24 * 60 * 60;

@Injectable()
export class RedisIdWorker {
  private readonly namespace: string;

  constructor(
    private readonly redis: RedisService,
    @Inject(CONFIG) config: AppConfig,
  ) {
    this.namespace = redisKeyNamespace(config.databaseUrl);
  }

  async nextId(prefix: string): Promise<string> {
    const now = new Date();
    const timestamp = BigInt(Math.floor(now.getTime() / 1000)) - ID_EPOCH_SECONDS;
    if (timestamp < 0n) throw new Error('System clock precedes the RedisIdWorker epoch');
    const dateKey = `${now.getUTCFullYear()}:${String(now.getUTCMonth() + 1).padStart(2, '0')}:${String(now.getUTCDate()).padStart(2, '0')}`;
    const counterKey = `${this.namespace}:icr:${prefix}:${dateKey}`;
    const sequence = BigInt(await this.redis.incr(counterKey));
    if (sequence === 1n) await this.redis.expire(counterKey, DAILY_KEY_TTL_SECONDS);
    if (sequence > SEQUENCE_MASK) throw new Error(`Daily ID sequence overflow for ${prefix}`);
    return ((timestamp << SEQUENCE_BITS) | sequence).toString();
  }

  static parseId(id: string): { timestampSeconds: bigint; sequence: bigint } {
    const value = BigInt(id);
    return {
      timestampSeconds: (value >> SEQUENCE_BITS) + ID_EPOCH_SECONDS,
      sequence: value & SEQUENCE_MASK,
    };
  }
}
