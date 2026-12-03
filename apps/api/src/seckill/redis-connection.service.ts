import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { CONFIG, type AppConfig } from '../config';

@Injectable()
export class RedisConnectionService implements OnModuleDestroy {
  private readonly client: Redis;
  private readonly logger = new Logger(RedisConnectionService.name);
  private connecting: Promise<void> | null = null;

  constructor(@Inject(CONFIG) config: AppConfig) {
    this.client = new Redis(config.redisUrl, {
      lazyConnect: true,
      connectTimeout: 5000,
      maxRetriesPerRequest: 1,
    });
    this.client.on('error', (error) => this.logger.error(error.message));
  }

  async eval(script: string, keys: string[], args: string[] = []): Promise<unknown> {
    await this.connect();
    return this.client.eval(script, keys.length, ...keys, ...args);
  }

  async deleteKeys(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    await this.connect();
    return this.client.del(...keys);
  }

  async onModuleDestroy(): Promise<void> {
    this.client.disconnect();
  }

  private async connect(): Promise<void> {
    if (this.client.status === 'ready') return;
    if (!this.connecting) this.connecting = this.client.connect();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }
}
