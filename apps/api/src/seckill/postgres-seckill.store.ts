import { Injectable } from '@nestjs/common';
import { Database } from '../database';
import {
  SECKILL_CAMPAIGN_ID,
  type SeckillClaimResult,
  type SeckillInventoryState,
} from './seckill.constants';

interface StateRow {
  remaining: number;
  claimed_code: string | null;
  order_id: string | null;
}

interface CodeRow {
  code: string;
}

@Injectable()
export class PostgresSeckillStore {
  constructor(private readonly db: Database) {}

  async state(userId: string): Promise<SeckillInventoryState> {
    const rows = await this.db.query<StateRow>(
      `SELECT
         count(*) FILTER (WHERE c.claimed_by IS NULL)::integer AS remaining,
         max(c.code) FILTER (WHERE c.claimed_by = $2) AS claimed_code,
         max(o.id::text) FILTER (WHERE c.claimed_by = $2) AS order_id
       FROM steam_forum.seckill_codes AS c
       LEFT JOIN steam_forum.seckill_orders AS o
         ON o.campaign_id = c.campaign_id AND o.code = c.code
       WHERE c.campaign_id = $1`,
      [SECKILL_CAMPAIGN_ID, userId],
    );
    const row = rows[0];
    return {
      remaining: row?.remaining ?? 0,
      claimedCode: row?.claimed_code ?? null,
      orderId: row?.order_id ?? null,
    };
  }

  async claim(userId: string): Promise<SeckillClaimResult> {
    return this.db.transaction(async (query) => {
      await query(
        'SELECT id FROM steam_forum.seckill_campaigns WHERE id = $1 FOR UPDATE',
        [SECKILL_CAMPAIGN_ID],
      );
      const existing = await query<CodeRow>(
        'SELECT code FROM steam_forum.seckill_codes WHERE campaign_id = $1 AND claimed_by = $2',
        [SECKILL_CAMPAIGN_ID, userId],
      );
      if (existing[0]) return { status: 'already_claimed', code: existing[0].code, orderId: null };

      const available = await query<CodeRow>(
        `SELECT code
         FROM steam_forum.seckill_codes
         WHERE campaign_id = $1 AND claimed_by IS NULL
         ORDER BY code ASC
         LIMIT 1
         FOR UPDATE`,
        [SECKILL_CAMPAIGN_ID],
      );
      if (!available[0]) return { status: 'sold_out', code: null, orderId: null };

      await query(
        `UPDATE steam_forum.seckill_codes
         SET claimed_by = $3, claimed_at = CURRENT_TIMESTAMP
         WHERE campaign_id = $1 AND code = $2`,
        [SECKILL_CAMPAIGN_ID, available[0].code, userId],
      );
      return { status: 'claimed', code: available[0].code, orderId: null };
    });
  }

  async resetForBenchmark(): Promise<void> {
    await this.db.transaction(async (query) => {
      await query('DELETE FROM steam_forum.seckill_orders WHERE campaign_id = $1', [SECKILL_CAMPAIGN_ID]);
      await query(
        `UPDATE steam_forum.seckill_codes
         SET claimed_by = NULL, claimed_at = NULL
         WHERE campaign_id = $1`,
        [SECKILL_CAMPAIGN_ID],
      );
    });
  }
}
