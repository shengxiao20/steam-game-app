import { Injectable, NotFoundException } from '@nestjs/common';
import { Database } from '../database';
import { SECKILL_CAMPAIGN_ID, type SeckillClaimResult, type SeckillInventoryState } from './seckill.constants';

@Injectable()
export class PostgresSeckillStore {
  constructor(private readonly db: Database) {}

  async claim(userId: string): Promise<SeckillClaimResult> {
    return this.db.transaction(async (query) => {
      const campaign = await query<{ id: string }>(
        'SELECT id FROM steam_forum.seckill_campaigns WHERE id = $1 FOR UPDATE',
        [SECKILL_CAMPAIGN_ID],
      );
      if (!campaign[0]) throw new NotFoundException('秒杀活动不存在');

      const existing = await query<{ code: string }>(
        'SELECT code FROM steam_forum.seckill_codes WHERE campaign_id = $1 AND claimed_by = $2',
        [SECKILL_CAMPAIGN_ID, userId],
      );
      if (existing[0]) return { status: 'already_claimed', code: existing[0].code };

      const available = await query<{ code: string }>(
        `SELECT code FROM steam_forum.seckill_codes
         WHERE campaign_id = $1 AND claimed_by IS NULL
         ORDER BY code LIMIT 1 FOR UPDATE`,
        [SECKILL_CAMPAIGN_ID],
      );
      if (!available[0]) return { status: 'sold_out', code: null };

      const updated = await query<{ code: string }>(
        `UPDATE steam_forum.seckill_codes
         SET claimed_by = $2, claimed_at = CURRENT_TIMESTAMP
         WHERE campaign_id = $1 AND code = $3 AND claimed_by IS NULL
         RETURNING code`,
        [SECKILL_CAMPAIGN_ID, userId, available[0].code],
      );
      if (!updated[0]) throw new Error('Locked seckill code could not be claimed');
      return { status: 'claimed', code: updated[0].code };
    });
  }

  async state(userId: string): Promise<SeckillInventoryState> {
    const rows = await this.db.query<{ remaining: number; claimed_code: string | null }>(
      `SELECT
         (SELECT count(*)::int FROM steam_forum.seckill_codes
          WHERE campaign_id = campaign.id AND claimed_by IS NULL) AS remaining,
         (SELECT code FROM steam_forum.seckill_codes
          WHERE campaign_id = campaign.id AND claimed_by = $2) AS claimed_code
       FROM steam_forum.seckill_campaigns AS campaign
       WHERE campaign.id = $1`,
      [SECKILL_CAMPAIGN_ID, userId],
    );
    if (!rows[0]) throw new NotFoundException('秒杀活动不存在');
    return { remaining: rows[0].remaining, claimedCode: rows[0].claimed_code };
  }
}
