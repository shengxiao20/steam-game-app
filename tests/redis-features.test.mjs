import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { createApp } = require('../apps/api/dist/app.js');
const { readConfig } = require('../apps/api/dist/config.js');
const { RedisService } = require('../apps/api/dist/redis/redis.service.js');
const { RedisLockService } = require('../apps/api/dist/redis/redis-lock.service.js');
const { RedisIdWorker } = require('../apps/api/dist/redis/redis-id-worker.js');
const {
  redisKeyNamespace,
  sessionRedisKey,
} = require('../apps/api/dist/redis/redis.constants.js');
const { SESSION_TTL_SECONDS } = require('../apps/api/dist/auth/auth.service.js');
const { Client } = pg;

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testDatabaseUrl = process.env.FORUM_TEST_DATABASE_URL;
const appOrigin = 'http://localhost:3000';
let db;
let app;
let apiOrigin;
let createdSchema = false;

function configForTest() {
  if (!testDatabaseUrl) throw new Error('FORUM_TEST_DATABASE_URL is required');
  const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\/+/, ''));
  if (databaseName !== 'steam_forum_test') throw new Error('Redis feature tests require steam_forum_test');
  return readConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
    API_HOST: '127.0.0.1',
    API_PORT: '3102',
    APP_ORIGIN: appOrigin,
    COOKIE_SECURE: 'false',
    NODE_ENV: 'test',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  });
}

function extractToken(cookieHeader) {
  return cookieHeader.split(';', 1)[0].split('=')[1];
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function registerUser(username, password = 'redis-test-password-123') {
  const response = await fetch(`${apiOrigin}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: appOrigin },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 201);
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie);
  return {
    cookie: setCookie.split(';', 1)[0],
    token: extractToken(setCookie),
    data: await response.json(),
  };
}

before(async () => {
  const config = configForTest();
  db = new Client({ connectionString: testDatabaseUrl });
  await db.connect();
  assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name, 'steam_forum_test');
  if ((await db.query("SELECT to_regnamespace('steam_forum') AS schema")).rows[0].schema) {
    throw new Error('steam_forum_test already contains steam_forum; refusing to overwrite it');
  }

  await db.query(await readFile(join(root, 'data/schema.sql'), 'utf8'));
  createdSchema = true;
  for (const file of [
    'data/001_forum.sql',
    'data/002_game_indexes.sql',
    'data/003_dataset.sql',
    'data/004_source_reviews.sql',
    'data/005_schema_cleanup.sql',
    'data/006_restore_review_score_description.sql',
    'data/007_seckill.sql',
    'data/008_seckill_orders.sql',
  ]) {
    const sql = await readFile(join(root, file), 'utf8');
    if (file === 'data/007_seckill.sql') {
      const batchId = randomUUID();
      await db.query(
        `INSERT INTO steam_forum.import_batches (id, source_file, source_sha256, record_count, quality_report)
         VALUES ($1, 'redis-features-fixture', $2, 1, '{}'::jsonb)`,
        [batchId, 'c'.repeat(64)],
      );
      await db.query(
        `INSERT INTO steam_forum.games
           (steam_appid, name, is_released, release_date, achievement_count, is_free,
            source_price, source_price_currency, price_status, metacritic_score, import_batch_id)
         VALUES (730, 'Counter-Strike 2', true, '2012-08-21', 0, true, 0, 'USD', 'free', 83, $1)`,
        [batchId],
      );
      await db.query(
        `INSERT INTO steam_forum.game_steam_review_stats
           (steam_appid, total_reviews, positive_reviews, negative_reviews, positive_percentage, review_score_description, import_batch_id)
         VALUES (730, 1000, 900, 100, 90.00, 'Very Positive', $1)`,
        [batchId],
      );
      const genreId = (await db.query(`INSERT INTO steam_forum.genres (name) VALUES ('Action') RETURNING id`)).rows[0].id;
      const platformId = (await db.query(`INSERT INTO steam_forum.platforms (name) VALUES ('windows') RETURNING id`)).rows[0].id;
      await db.query(`INSERT INTO steam_forum.game_genres (steam_appid, genre_id) VALUES (730, $1)`, [genreId]);
      await db.query(`INSERT INTO steam_forum.game_platforms (steam_appid, platform_id) VALUES (730, $1)`, [platformId]);
    }
    await db.query(sql);
  }

  app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  apiOrigin = `http://127.0.0.1:${address.port}/api`;
  await app.get(RedisService).deleteByPattern(`${redisKeyNamespace(testDatabaseUrl)}:*`);
});

after(async () => {
  if (app) {
    await app.get(RedisService).deleteByPattern(`${redisKeyNamespace(testDatabaseUrl)}:*`);
    await app.close();
  }
  if (db) {
    if (createdSchema) await db.query('DROP SCHEMA steam_forum CASCADE');
    await db.end();
  }
});

test('Health check reports both PostgreSQL and Redis ready', async () => {
  const response = await fetch(`${apiOrigin}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', postgres: 'ok', redis: 'ok' });
});

test('Item 1: Redis Hash sessions refresh sliding TTL on public routes, rotate on re-login, and clear on logout', async () => {
  const redis = app.get(RedisService);
  const account = await registerUser('redis_session_user');
  const key = sessionRedisKey(testDatabaseUrl, sha256(account.token));

  const storedHash = await redis.hgetall(key);
  assert.equal(storedHash.id, account.data.user.id);
  assert.equal(storedHash.username, 'redis_session_user');
  assert.equal(storedHash.role, 'user');
  const initialTtl = await redis.ttl(key);
  assert.ok(initialTtl > SESSION_TTL_SECONDS - 15 && initialTtl <= SESSION_TTL_SECONDS);

  // Shrink TTL to 60s and hit a PUBLIC endpoint; global SessionRefreshGuard must slide TTL back up.
  await redis.expire(key, 60);
  assert.ok((await redis.ttl(key)) <= 60);
  const publicResponse = await fetch(`${apiOrigin}/games/filters`, {
    headers: { cookie: account.cookie },
  });
  assert.equal(publicResponse.status, 200);
  const refreshedTtl = await redis.ttl(key);
  assert.ok(refreshedTtl > SESSION_TTL_SECONDS - 15);

  // Malformed session cookie is rejected immediately by SessionRefreshGuard.
  const malformed = await fetch(`${apiOrigin}/auth/session`, {
    headers: { cookie: 'steam_forum_session=not-a-64-hex-token' },
  });
  assert.equal(malformed.status, 401);

  // Re-login rotates the Redis session key and invalidates the previous token.
  const relogin = await fetch(`${apiOrigin}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: appOrigin, cookie: account.cookie },
    body: JSON.stringify({ username: 'redis_session_user', password: 'redis-test-password-123' }),
  });
  assert.equal(relogin.status, 200);
  const rotatedCookie = relogin.headers.get('set-cookie').split(';', 1)[0];
  assert.deepEqual(await redis.hgetall(key), {});
  const oldSessionCheck = await fetch(`${apiOrigin}/auth/session`, {
    headers: { cookie: account.cookie },
  });
  assert.equal((await oldSessionCheck.json()).user, null);

  // Logout deletes the active Redis session.
  const logout = await fetch(`${apiOrigin}/auth/logout`, {
    method: 'POST',
    headers: { origin: appOrigin, cookie: rotatedCookie },
  });
  assert.equal(logout.status, 204);
  const afterLogoutProtected = await fetch(`${apiOrigin}/seckill`, {
    headers: { cookie: rotatedCookie },
  });
  assert.equal(afterLogoutProtected.status, 401);
});

test('Item 0/3: RedisLockService enforces mutual exclusion, owner-safe unlock, and watchdog renewal; RedisIdWorker generates unique 64-bit IDs', async () => {
  const lock = app.get(RedisLockService);
  const redis = app.get(RedisService);
  const idWorker = app.get(RedisIdWorker);
  const lockKey = `${redisKeyNamespace(testDatabaseUrl)}:test:dist-lock`;

  // Mutual exclusion + owner-safe unlock (Holder A cannot delete Holder B's lock after expiry).
  const holderA = await lock.acquire(lockKey, { ttlMs: 120 });
  assert.ok(holderA);
  assert.equal(await lock.acquire(lockKey, { ttlMs: 5000 }), null);
  await sleep(160);
  const holderB = await lock.acquire(lockKey, { ttlMs: 5000 });
  assert.ok(holderB);
  assert.equal(await holderA.release(), false);
  assert.equal(await redis.get(lockKey), holderB.token);
  assert.equal(await holderB.release(), true);
  assert.equal(await redis.get(lockKey), null);

  // Watchdog renewal keeps a short-TTL lock alive past its initial expiry until explicitly released.
  const renewKey = `${redisKeyNamespace(testDatabaseUrl)}:test:watchdog-lock`;
  const renewed = await lock.acquire(renewKey, { ttlMs: 240, renew: true });
  assert.ok(renewed);
  await sleep(420);
  assert.equal(await redis.get(renewKey), renewed.token);
  assert.equal(await renewed.release(), true);
  assert.equal(await redis.get(renewKey), null);

  // RedisIdWorker generates 200 unique positive 64-bit time-ordered IDs under concurrency.
  const ids = await Promise.all(Array.from({ length: 200 }, () => idWorker.nextId('order')));
  assert.equal(new Set(ids).size, 200);
  const nowSeconds = BigInt(Math.floor(Date.now() / 1000));
  for (const id of ids) {
    const parsed = RedisIdWorker.parseId(id);
    assert.ok(BigInt(id) > 0n);
    assert.ok(parsed.timestampSeconds >= nowSeconds - 5n && parsed.timestampSeconds <= nowSeconds + 5n);
    assert.ok(parsed.sequence >= 1n && parsed.sequence <= 200n);
  }
});
