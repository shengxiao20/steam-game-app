import { Injectable, NotFoundException } from '@nestjs/common';
import { Database } from '../database';
import { RedisSeckillStore } from './redis-seckill.store';
import {
  SECKILL_CAMPAIGN_ID,
  type SeckillClaimResult,
  type SeckillInventoryState,
} from './seckill.constants';

interface CampaignRow {
  id: string;
  steam_appid: number;
  game_name: string | null;
  capacity: number;
}

export interface SeckillStatus extends SeckillInventoryState {
  campaignId: string;
  steamAppid: number;
  gameName: string | null;
  capacity: number;
  claimed: boolean;
}

@Injectable()
export class SeckillService {
  constructor(
    private readonly db: Database,
    private readonly store: RedisSeckillStore,
  ) {}

  async status(userId: string): Promise<SeckillStatus> {
    const campaigns = await this.db.query<CampaignRow>(
      `SELECT campaign.id, campaign.steam_appid, games.name AS game_name, campaign.capacity
       FROM steam_forum.seckill_campaigns AS campaign
       JOIN steam_forum.games AS games ON games.steam_appid = campaign.steam_appid
       WHERE campaign.id = $1`,
      [SECKILL_CAMPAIGN_ID],
    );
    const campaign = campaigns[0];
    if (!campaign) throw new NotFoundException('秒杀活动不存在');
    const inventory = await this.store.state(userId);
    return {
      campaignId: campaign.id,
      steamAppid: campaign.steam_appid,
      gameName: campaign.game_name,
      capacity: campaign.capacity,
      remaining: inventory.remaining,
      claimedCode: inventory.claimedCode,
      orderId: inventory.orderId,
      claimed: inventory.claimedCode !== null,
    };
  }

  claim(userId: string): Promise<SeckillClaimResult> {
    return this.store.claim(userId);
  }
}
