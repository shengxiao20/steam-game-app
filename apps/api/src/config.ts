export interface AppConfig {
  databaseUrl: string;
  redisUrl: string;
  host: string;
  port: number;
  appOrigin: string;
  cookieSecure: boolean;
}
export const CONFIG = Symbol('APP_CONFIG');

export function readConfig(env: NodeJS.ProcessEnv): AppConfig {
  for (const name of ['DATABASE_URL', 'API_HOST', 'API_PORT', 'APP_ORIGIN', 'COOKIE_SECURE', 'NODE_ENV']) {
    if (!env[name]) throw new Error(`${name} is required`);
  }
  const databaseUrl = env.DATABASE_URL!;
  if (!['postgres:', 'postgresql:'].includes(new URL(databaseUrl).protocol)) {
    throw new Error('DATABASE_URL must be a PostgreSQL URL');
  }
  if (env.API_HOST !== '127.0.0.1') throw new Error('API_HOST must be 127.0.0.1; expose only the Nuxt proxy');
  if (!/^\d+$/.test(env.API_PORT!)) throw new Error('API_PORT must be an integer');
  const port = Number(env.API_PORT);
  if (port < 1024 || port > 65535) throw new Error('API_PORT must be between 1024 and 65535');
  const origin = new URL(env.APP_ORIGIN!);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== env.APP_ORIGIN) {
    throw new Error('APP_ORIGIN must be an HTTP(S) origin without a trailing slash');
  }
  if (!['true', 'false'].includes(env.COOKIE_SECURE!)) throw new Error('COOKIE_SECURE must be true or false');
  if (!['development', 'test', 'production'].includes(env.NODE_ENV!)) throw new Error('Invalid NODE_ENV');
  if (env.NODE_ENV === 'production' && (origin.protocol !== 'https:' || env.COOKIE_SECURE !== 'true')) {
    throw new Error('Production requires HTTPS and COOKIE_SECURE=true');
  }
  const redisUrl = env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  if (!['redis:', 'rediss:'].includes(new URL(redisUrl).protocol)) throw new Error('REDIS_URL must be a Redis URL');
  return {
    databaseUrl, redisUrl, host: env.API_HOST, port,
    appOrigin: origin.origin, cookieSecure: env.COOKIE_SECURE === 'true',
  };
}
