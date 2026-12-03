import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PostgresSeckillStore } from './postgres-seckill.store';
import { RedisConnectionService } from './redis-connection.service';
import { RedisSeckillStore } from './redis-seckill.store';
import { SeckillController } from './seckill.controller';
import { SeckillService } from './seckill.service';

@Module({
  imports: [AuthModule],
  controllers: [SeckillController],
  providers: [RedisConnectionService, PostgresSeckillStore, RedisSeckillStore, SeckillService],
  exports: [RedisConnectionService, PostgresSeckillStore, RedisSeckillStore, SeckillService],
})
export class SeckillModule {}
