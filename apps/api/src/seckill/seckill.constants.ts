export const SECKILL_CAMPAIGN_ID = 'cs2-free-20';
export const SECKILL_STEAM_APPID = 730;
export const SECKILL_CAPACITY = 20;

export type SeckillClaimStatus = 'claimed' | 'already_claimed' | 'sold_out';
export interface SeckillClaimResult { status: SeckillClaimStatus; code: string | null }
export interface SeckillInventoryState { remaining: number; claimedCode: string | null }

export function seckillRedisKeys(databaseUrl: string) {
  const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\/+/, '')) || 'default';
  const safeDatabaseName = databaseName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const keyTag = `{${safeDatabaseName}-${SECKILL_CAMPAIGN_ID}}`;
  const prefix = `steam-seckill:${keyTag}`;
  return {
    pool: `${prefix}:pool`,
    claims: `${prefix}:claims`,
    ready: `${prefix}:ready`,
  };
}
