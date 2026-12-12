import { safeDatabaseTag } from '../redis/redis.constants';

export const SECKILL_CAMPAIGN_ID = 'cs2-free-20';
export const SECKILL_STEAM_APPID = 730;
export const SECKILL_CAPACITY = 20;
export const SECKILL_STREAM_GROUP = 'seckill-orders';

export type SeckillClaimStatus = 'claimed' | 'already_claimed' | 'sold_out';

export interface SeckillClaimResult {
  status: SeckillClaimStatus;
  code: string | null;
  orderId: string | null;
}

export interface SeckillInventoryState {
  remaining: number;
  claimedCode: string | null;
  orderId: string | null;
}

export interface SeckillRedisKeys {
  pool: string;
  claims: string;
  orders: string;
  ready: string;
  stream: string;
  group: string;
  persistLockPrefix: string;
}

export function seckillRedisKeys(databaseUrl: string): SeckillRedisKeys {
  const safeDatabaseName = safeDatabaseTag(databaseUrl);
  const prefix = `steam-seckill:{${safeDatabaseName}-${SECKILL_CAMPAIGN_ID}}`;
  return {
    pool: `${prefix}:pool`,
    claims: `${prefix}:claims`,
    orders: `${prefix}:orders`,
    ready: `${prefix}:ready`,
    stream: `${prefix}:stream`,
    group: SECKILL_STREAM_GROUP,
    persistLockPrefix: `${prefix}:lock:persist`,
  };
}
