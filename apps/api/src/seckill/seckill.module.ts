import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PostgresSeckillStore } from './postgres-seckill.store';
import { RedisSeckillStore } from './redis-seckill.store';
import { SeckillController } from './seckill.controller';
import { SeckillOrderConsumer } from './seckill-order.consumer';
import { SeckillService } from './seckill.service';

@Module({
  imports: [AuthModule],
  controllers: [SeckillController],
  providers: [SeckillOrderConsumer, PostgresSeckillStore, RedisSeckillStore, SeckillService],
  exports: [SeckillOrderConsumer, PostgresSeckillStore, RedisSeckillStore, SeckillService],
})
export class SeckillModule {}
