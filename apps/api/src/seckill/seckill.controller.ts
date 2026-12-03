import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { User } from '@steam-forum/contracts';
import { CurrentUser, SignedIn } from '../auth/auth.guards';
import { SeckillService, type SeckillStatus } from './seckill.service';
import type { SeckillClaimResult } from './seckill.constants';

@Controller('seckill')
export class SeckillController {
  constructor(private readonly seckill: SeckillService) {}

  @Get()
  @SignedIn()
  status(@CurrentUser() user: User): Promise<SeckillStatus> {
    return this.seckill.status(user.id);
  }

  @Post('claim')
  @HttpCode(200)
  @SignedIn()
  claim(@CurrentUser() user: User): Promise<SeckillClaimResult> {
    return this.seckill.claim(user.id);
  }
}
