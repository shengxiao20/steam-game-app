import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.service';

const UNLOCK_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

export interface AcquireLockOptions {
  ttlMs?: number;
  renew?: boolean;
}

export interface RedisLockHandle {
  readonly key: string;
  readonly token: string;
  release(): Promise<boolean>;
}

@Injectable()
export class RedisLockService {
  private readonly instancePrefix = randomUUID();
  private readonly logger = new Logger(RedisLockService.name);

  constructor(private readonly redis: RedisService) {}

  async acquire(key: string, options: AcquireLockOptions = {}): Promise<RedisLockHandle | null> {
    const ttlMs = options.ttlMs ?? 10_000;
    const token = `${this.instancePrefix}:${randomUUID()}`;
    const acquired = await this.redis.setNxPx(key, token, ttlMs);
    if (!acquired) return null;

    let released = false;
    let renewTimer: ReturnType<typeof setInterval> | null = null;
    if (options.renew) {
      const intervalMs = Math.max(50, Math.floor(ttlMs / 3));
      renewTimer = setInterval(() => {
        if (released) return;
        void this.redis.eval(RENEW_SCRIPT, [key], [token, String(ttlMs)])
          .then((result) => {
            if (Number(result) === 0 && renewTimer) {
              clearInterval(renewTimer);
              renewTimer = null;
            }
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.warn(`Failed to renew Redis lock ${key}: ${message}`);
          });
      }, intervalMs);
      renewTimer.unref();
    }

    return {
      key,
      token,
      release: async () => {
        if (released) return false;
        released = true;
        if (renewTimer) {
          clearInterval(renewTimer);
          renewTimer = null;
        }
        const result = await this.redis.eval(UNLOCK_SCRIPT, [key], [token]);
        return Number(result) === 1;
      },
    };
  }

  async withLock<T>(
    key: string,
    operation: () => Promise<T>,
    options: AcquireLockOptions = {},
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    const handle = await this.acquire(key, options);
    if (!handle) return { acquired: false };
    try {
      return { acquired: true, value: await operation() };
    } finally {
      await handle.release();
    }
  }
}
