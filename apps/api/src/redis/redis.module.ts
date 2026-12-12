import { Global, Module } from '@nestjs/common';
import { RedisIdWorker } from './redis-id-worker';
import { RedisLockService } from './redis-lock.service';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [RedisService, RedisLockService, RedisIdWorker],
  exports: [RedisService, RedisLockService, RedisIdWorker],
})
export class RedisModule {}
