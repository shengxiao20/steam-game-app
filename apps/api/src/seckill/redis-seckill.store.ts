import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { Database } from '../database';
import { RedisConnectionService } from './redis-connection.service';
import {
  SECKILL_CAMPAIGN_ID,
  SECKILL_CAPACITY,
  seckillRedisKeys,
  type SeckillClaimResult,
  type SeckillInventoryState,
} from './seckill.constants';

const INITIALIZE_SCRIPT = `
if redis.call('EXISTS', KEYS[3]) == 1 then
  return 0
end
if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('EXISTS', KEYS[2]) == 1 then
  return redis.error_reply('seckill keys exist without an initialization marker')
end
for i = 1, #ARGV do
  redis.call('RPUSH', KEYS[1], ARGV[i])
end
redis.call('SET', KEYS[3], 'ready')
return #ARGV
`;

const CLAIM_SCRIPT = `
local previous = redis.call('HGET', KEYS[2], ARGV[1])
if previous then
  return {2, previous}
end
local code = redis.call('RPOP', KEYS[1])
if not code then
  return {0, ''}
end
redis.call('HSET', KEYS[2], ARGV[1], code)
return {1, code}
`;

const STATE_SCRIPT = `
local code = redis.call('HGET', KEYS[2], ARGV[1])
return {redis.call('LLEN', KEYS[1]), code or ''}
`;

interface CampaignCodes {
  capacity: number;
  total_codes: number;
  claimed_codes: number;
  codes: string[];
}

@Injectable()
export class RedisSeckillStore {
  private readonly keys: ReturnType<typeof seckillRedisKeys>;
  private initialization: Promise<void> | null = null;

  constructor(
    private readonly redis: RedisConnectionService,
    private readonly db: Database,
    @Inject(CONFIG) config: AppConfig,
  ) {
    this.keys = seckillRedisKeys(config.databaseUrl);
  }

  async claim(userId: string): Promise<SeckillClaimResult> {
    await this.ensureInitialized();
    const result = await this.redis.eval(CLAIM_SCRIPT, [this.keys.pool, this.keys.claims], [userId]) as Array<number | string>;
    const code = result[1] ? String(result[1]) : null;
    switch (Number(result[0])) {
      case 1: return { status: 'claimed', code };
      case 2: return { status: 'already_claimed', code };
      case 0: return { status: 'sold_out', code: null };
      default: throw new Error('Redis returned an invalid seckill claim result');
    }
  }

  async state(userId: string): Promise<SeckillInventoryState> {
    await this.ensureInitialized();
    const result = await this.redis.eval(STATE_SCRIPT, [this.keys.pool, this.keys.claims], [userId]) as Array<number | string>;
    if (result.length !== 2) throw new Error('Redis returned an invalid seckill state');
    const remaining = Number(result[0]);
    if (!Number.isInteger(remaining) || remaining < 0 || remaining > SECKILL_CAPACITY) {
      throw new Error('Redis returned an invalid seckill inventory count');
    }
    return { remaining, claimedCode: result[1] ? String(result[1]) : null };
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialization) return this.initialization;
    const created = (async () => {
      const rows = await this.db.query<CampaignCodes>(
        `SELECT campaign.capacity,
                count(code.code)::int AS total_codes,
                count(code.code) FILTER (WHERE code.claimed_by IS NOT NULL)::int AS claimed_codes,
                COALESCE(array_agg(code.code ORDER BY code.code)
                  FILTER (WHERE code.code IS NOT NULL), ARRAY[]::text[]) AS codes
         FROM steam_forum.seckill_campaigns AS campaign
         LEFT JOIN steam_forum.seckill_codes AS code ON code.campaign_id = campaign.id
         WHERE campaign.id = $1
         GROUP BY campaign.id`,
        [SECKILL_CAMPAIGN_ID],
      );
      const campaign = rows[0];
      if (!campaign) throw new NotFoundException('秒杀活动不存在');
      if (campaign.capacity !== SECKILL_CAPACITY || campaign.total_codes !== SECKILL_CAPACITY
          || campaign.claimed_codes !== 0 || campaign.codes.length !== SECKILL_CAPACITY) {
        throw new Error('PostgreSQL seckill catalog does not match the Redis campaign inventory');
      }
      await this.redis.eval(
        INITIALIZE_SCRIPT,
        [this.keys.pool, this.keys.claims, this.keys.ready],
        campaign.codes,
      );
    })();
    this.initialization = created.catch((error: unknown) => {
      this.initialization = null;
      throw error;
    });
    await this.initialization;
  }
}
