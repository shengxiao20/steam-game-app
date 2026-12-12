import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { Database } from '../database';
import { RedisIdWorker } from '../redis/redis-id-worker';
import { RedisService } from '../redis/redis.service';
import {
  SECKILL_CAMPAIGN_ID,
  seckillRedisKeys,
  type SeckillClaimResult,
  type SeckillInventoryState,
  type SeckillRedisKeys,
} from './seckill.constants';
import { SeckillOrderConsumer } from './seckill-order.consumer';

const INIT_SCRIPT = `
if redis.call('EXISTS', KEYS[4]) == 1 then
  return 0
end
redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])
local unclaimedCount = tonumber(ARGV[1])
if unclaimedCount > 0 then
  redis.call('RPUSH', KEYS[1], unpack(ARGV, 2, 1 + unclaimedCount))
end
local claimedStart = 2 + unclaimedCount
local idx = claimedStart
while idx + 2 <= #ARGV do
  redis.call('HSET', KEYS[2], ARGV[idx], ARGV[idx + 1])
  if ARGV[idx + 2] ~= '' then
    redis.call('HSET', KEYS[3], ARGV[idx], ARGV[idx + 2])
  end
  idx = idx + 3
end
redis.call('SET', KEYS[4], '1')
return 1
`;

const CLAIM_SCRIPT = `
local existing = redis.call('HGET', KEYS[2], ARGV[1])
if existing then
  local existingOrder = redis.call('HGET', KEYS[3], ARGV[1]) or ''
  return {2, existing, existingOrder}
end
local code = redis.call('RPOP', KEYS[1])
if not code then
  return {0, '', ''}
end
redis.call('HSET', KEYS[2], ARGV[1], code)
redis.call('HSET', KEYS[3], ARGV[1], ARGV[2])
redis.call('XADD', KEYS[4], '*', 'orderId', ARGV[2], 'campaignId', ARGV[3], 'userId', ARGV[1], 'code', code)
return {1, code, ARGV[2]}
`;

const STATE_SCRIPT = `
local remaining = redis.call('LLEN', KEYS[1])
local claimed = redis.call('HGET', KEYS[2], ARGV[1])
local orderId = redis.call('HGET', KEYS[3], ARGV[1])
return {remaining, claimed or '', orderId or ''}
`;

interface CodeRow {
  code: string;
  claimed_by: string | null;
  order_id: string | null;
}

@Injectable()
export class RedisSeckillStore {
  private readonly keys: SeckillRedisKeys;
  private initPromise: Promise<void> | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly idWorker: RedisIdWorker,
    private readonly consumer: SeckillOrderConsumer,
    private readonly db: Database,
    @Inject(CONFIG) config: AppConfig,
  ) {
    this.keys = seckillRedisKeys(config.databaseUrl);
  }

  getKeys(): SeckillRedisKeys {
    return this.keys;
  }

  async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initialize().finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  async state(userId: string): Promise<SeckillInventoryState> {
    await this.ensureInitialized();
    const [remaining, claimedCode, orderId] = await this.redis.eval(
      STATE_SCRIPT,
      [this.keys.pool, this.keys.claims, this.keys.orders],
      [userId],
    ) as [number, string, string];
    return {
      remaining: Number(remaining),
      claimedCode: claimedCode || null,
      orderId: orderId || null,
    };
  }

  async claim(userId: string): Promise<SeckillClaimResult> {
    await this.ensureInitialized();
    const orderId = await this.idWorker.nextId('seckill');
    const [statusCode, code, resultOrderId] = await this.redis.eval(
      CLAIM_SCRIPT,
      [this.keys.pool, this.keys.claims, this.keys.orders, this.keys.stream],
      [userId, orderId, SECKILL_CAMPAIGN_ID],
    ) as [number, string, string];
    if (statusCode === 1) return { status: 'claimed', code, orderId: resultOrderId || null };
    if (statusCode === 2) return { status: 'already_claimed', code, orderId: resultOrderId || null };
    return { status: 'sold_out', code: null, orderId: null };
  }

  async drainAsyncOrders(timeoutMs = 5000): Promise<void> {
    await this.consumer.drain(timeoutMs);
  }

  async resetForBenchmark(): Promise<void> {
    await this.consumer.stop();
    await this.redis.deleteKeys([
      this.keys.pool,
      this.keys.claims,
      this.keys.orders,
      this.keys.ready,
      this.keys.stream,
    ]);
    await this.ensureInitialized();
  }

  private async initialize(): Promise<void> {
    const rows = await this.db.query<CodeRow>(
      `SELECT c.code, c.claimed_by, o.id::text AS order_id
       FROM steam_forum.seckill_codes AS c
       LEFT JOIN steam_forum.seckill_orders AS o
         ON o.campaign_id = c.campaign_id AND o.code = c.code
       WHERE c.campaign_id = $1
       ORDER BY c.code DESC`,
      [SECKILL_CAMPAIGN_ID],
    );
    const unclaimedCodes: string[] = [];
    const claimedTriples: string[] = [];
    for (const row of rows) {
      if (row.claimed_by === null) {
        unclaimedCodes.push(row.code);
      } else {
        claimedTriples.push(row.claimed_by, row.code, row.order_id ?? '');
      }
    }
    await this.redis.eval(
      INIT_SCRIPT,
      [this.keys.pool, this.keys.claims, this.keys.orders, this.keys.ready],
      [String(unclaimedCodes.length), ...unclaimedCodes, ...claimedTriples],
    );
    await this.consumer.ensureStarted();
  }
}
