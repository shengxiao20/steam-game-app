import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { createApp } = require('../apps/api/dist/app.js');
const { readConfig } = require('../apps/api/dist/config.js');
const { RedisService } = require('../apps/api/dist/redis/redis.service.js');
const { redisKeyNamespace } = require('../apps/api/dist/redis/redis.constants.js');
const { RedisIdWorker } = require('../apps/api/dist/redis/redis-id-worker.js');
const { RedisSeckillStore } = require('../apps/api/dist/seckill/redis-seckill.store.js');
const { SeckillOrderConsumer } = require('../apps/api/dist/seckill/seckill-order.consumer.js');
const { PostgresSeckillStore } = require('../apps/api/dist/seckill/postgres-seckill.store.js');
const { seckillRedisKeys } = require('../apps/api/dist/seckill/seckill.constants.js');
const { Client } = pg;

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testDatabaseUrl = process.env.FORUM_TEST_DATABASE_URL;
const appOrigin = 'http://localhost:3000';
const campaignId = 'cs2-free-20';
const testUserIds = Array.from({ length: 64 }, () => randomUUID());
let db;
let app;
let apiOrigin;
let keys;
let redisDataKeys;
let registeredCookie;
let registeredUserId;
let createdSchema = false;

function configForTest() {
  if (!testDatabaseUrl) throw new Error('FORUM_TEST_DATABASE_URL is required for seckill tests');
  const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\/+/, ''));
  if (databaseName !== 'steam_forum_test') throw new Error('Seckill tests require the steam_forum_test database');
  return readConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
    API_HOST: '127.0.0.1',
    API_PORT: '3101',
    APP_ORIGIN: appOrigin,
    COOKIE_SECURE: 'false',
    NODE_ENV: 'test',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  });
}

before(async () => {
  const config = configForTest();
  db = new Client({ connectionString: testDatabaseUrl });
  await db.connect();
  const currentDatabase = (await db.query('SELECT current_database() AS name')).rows[0].name;
  assert.equal(currentDatabase, 'steam_forum_test');
  const existingSchema = (await db.query("SELECT to_regnamespace('steam_forum') AS schema")).rows[0].schema;
  if (existingSchema) throw new Error('steam_forum_test already contains steam_forum; refusing to overwrite it');

  const schemaSql = await readFile(join(root, 'data/schema.sql'), 'utf8');
  const forumSql = await readFile(join(root, 'data/001_forum.sql'), 'utf8');
  const seckillSql = await readFile(join(root, 'data/007_seckill.sql'), 'utf8');
  const seckillOrdersSql = await readFile(join(root, 'data/008_seckill_orders.sql'), 'utf8');
  await db.query(schemaSql);
  createdSchema = true;
  await db.query(forumSql);
  const batchId = randomUUID();
  await db.query(
    `INSERT INTO steam_forum.import_batches
       (id, source_file, source_sha256, record_count, quality_report)
     VALUES ($1, 'seckill-test-fixture', $2, 1, '{}'::jsonb)`,
    [batchId, 'a'.repeat(64)],
  );
  await db.query(
    `INSERT INTO steam_forum.games
       (steam_appid, name, is_released, release_date, achievement_count, is_free,
        source_initial_price_usd, metacritic_score, import_batch_id)
     VALUES (730, 'Counter-Strike 2', true, '2012-08-21', 0, false, 0, 0, $1)`,
    [batchId],
  );
  await db.query(seckillSql);
  await db.query(seckillOrdersSql);
  const userRows = testUserIds.map((id, index) => `($${index * 2 + 1}::uuid, $${index * 2 + 2}, 'test-hash')`).join(',');
  const userValues = testUserIds.flatMap((id, index) => [id, `seckill_test_${String(index).padStart(3, '0')}`]);
  await db.query(`INSERT INTO steam_forum.users (id, username, password_hash) VALUES ${userRows}`, userValues);

  app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  apiOrigin = `http://127.0.0.1:${address.port}/api`;
  keys = seckillRedisKeys(testDatabaseUrl);
  redisDataKeys = [keys.pool, keys.claims, keys.orders, keys.ready, keys.stream];
  const redis = app.get(RedisService);
  await redis.deleteKeys(redisDataKeys);
  await redis.deleteByPattern(`${redisKeyNamespace(testDatabaseUrl)}:*`);

  const username = `seckill_web_${randomUUID().replaceAll('-', '').slice(0, 8)}`;
  const response = await fetch(`${apiOrigin}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: appOrigin },
    body: JSON.stringify({ username, password: 'seckill-test-password-123' }),
  });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('set-cookie');
  assert.ok(cookie);
  registeredCookie = cookie.split(';', 1)[0];
  const session = await response.json();
  assert.ok(session.user?.id);
  registeredUserId = session.user.id;
});

after(async () => {
  if (app) {
    const redis = app.get(RedisService);
    await app.get(SeckillOrderConsumer).stop();
    if (redisDataKeys) await redis.deleteKeys(redisDataKeys);
    await redis.deleteByPattern(`${redisKeyNamespace(testDatabaseUrl)}:*`);
    await app.close();
  }
  if (db) {
    if (createdSchema) await db.query('DROP SCHEMA steam_forum CASCADE');
    await db.end();
  }
});

test('Redis API keeps claims authenticated, idempotent, unique, capped at 20, and asynchronously persists orders to PostgreSQL', async () => {
  const unauthenticated = await fetch(`${apiOrigin}/seckill`);
  assert.equal(unauthenticated.status, 401);
  const unauthenticatedClaim = await fetch(`${apiOrigin}/seckill/claim`, {
    method: 'POST',
    headers: { origin: appOrigin },
  });
  assert.equal(unauthenticatedClaim.status, 401);

  const headers = { cookie: registeredCookie, origin: appOrigin };
  const initial = await fetch(`${apiOrigin}/seckill`, { headers });
  assert.equal(initial.status, 200);
  const initialState = await initial.json();
  assert.equal(initialState.steamAppid, 730);
  assert.equal(initialState.capacity, 20);
  assert.equal(initialState.remaining, 20);
  assert.equal(initialState.claimed, false);
  assert.equal(initialState.orderId, null);

  const firstResponse = await fetch(`${apiOrigin}/seckill/claim`, { method: 'POST', headers });
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  assert.equal(first.status, 'claimed');
  assert.match(first.code, /^MOCK-STEAM-730-\d{3}$/);
  assert.match(first.orderId, /^\d+$/);
  const parsedFirstId = RedisIdWorker.parseId(first.orderId);
  assert.ok(parsedFirstId.sequence >= 1n);

  const duplicateResponse = await fetch(`${apiOrigin}/seckill/claim`, { method: 'POST', headers });
  const duplicate = await duplicateResponse.json();
  assert.equal(duplicate.status, 'already_claimed');
  assert.equal(duplicate.code, first.code);
  assert.equal(duplicate.orderId, first.orderId);

  const redisStore = app.get(RedisSeckillStore);
  const sharedUserId = testUserIds[0];
  const duplicateRace = await Promise.all(Array.from({ length: 20 }, () => redisStore.claim(sharedUserId)));
  assert.equal(duplicateRace.filter(result => result.status === 'claimed').length, 1);
  assert.equal(duplicateRace.filter(result => result.status === 'already_claimed').length, 19);
  assert.equal(new Set(duplicateRace.map(result => result.code)).size, 1);
  assert.equal(new Set(duplicateRace.map(result => result.orderId)).size, 1);

  const otherClaims = await Promise.all(testUserIds.slice(1, 25).map(id => redisStore.claim(id)));
  assert.equal(otherClaims.filter(result => result.status === 'claimed').length, 18);
  assert.equal(otherClaims.filter(result => result.status === 'sold_out').length, 6);
  const codes = [first.code, ...duplicateRace.map(result => result.code), ...otherClaims.map(result => result.code).filter(Boolean)];
  assert.equal(new Set(codes).size, 20);
  const orderIds = [first.orderId, ...duplicateRace.map(result => result.orderId), ...otherClaims.map(result => result.orderId).filter(Boolean)];
  assert.equal(new Set(orderIds).size, 20);

  // Wait for Redis Stream consumer group to persist all 20 claims into PostgreSQL.
  await redisStore.drainAsyncOrders(5000);

  const persistedCodes = await db.query(
    'SELECT count(*)::int AS claimed FROM steam_forum.seckill_codes WHERE campaign_id = $1 AND claimed_by IS NOT NULL',
    [campaignId],
  );
  assert.equal(persistedCodes.rows[0].claimed, 20);

  const persistedOrders = await db.query(
    'SELECT id::text AS id, user_id, code FROM steam_forum.seckill_orders WHERE campaign_id = $1',
    [campaignId],
  );
  assert.equal(persistedOrders.rows.length, 20);
  const webOrder = persistedOrders.rows.find(row => row.user_id === registeredUserId);
  assert.ok(webOrder);
  assert.equal(webOrder.id, first.orderId);
  assert.equal(webOrder.code, first.code);

  const pendingAfterDrain = await app.get(RedisService).xpendingSummary(keys.stream, keys.group);
  assert.equal(pendingAfterDrain, 0);

  const finalResponse = await fetch(`${apiOrigin}/seckill`, { headers });
  const finalState = await finalResponse.json();
  assert.equal(finalState.remaining, 0);
  assert.equal(finalState.claimedCode, first.code);
  assert.equal(finalState.orderId, first.orderId);
  assert.equal(finalState.claimed, true);

  // Cold-start recovery: wiping Redis keys reloads claimed state from PostgreSQL without overselling.
  await app.get(SeckillOrderConsumer).stop();
  await app.get(RedisService).deleteKeys(redisDataKeys);
  const recoveredState = await redisStore.state(registeredUserId);
  assert.equal(recoveredState.remaining, 0);
  assert.equal(recoveredState.claimedCode, first.code);
  assert.equal(recoveredState.orderId, first.orderId);
  const lateAttempt = await redisStore.claim(testUserIds[29]);
  assert.equal(lateAttempt.status, 'sold_out');
});

test('Redis Stream consumer recovers unacknowledged messages from Pending-List', async () => {
  const consumer = app.get(SeckillOrderConsumer);
  const redis = app.get(RedisService);
  const idWorker = app.get(RedisIdWorker);
  await consumer.stop();
  await redis.deleteKeys(redisDataKeys);
  await db.query('DELETE FROM steam_forum.seckill_orders WHERE campaign_id = $1', [campaignId]);
  await db.query(
    'UPDATE steam_forum.seckill_codes SET claimed_by = NULL, claimed_at = NULL WHERE campaign_id = $1',
    [campaignId],
  );

  // Create consumer group, enqueue an order message, and deliver it to this consumer WITHOUT XACK.
  await redis.xgroupCreate(keys.stream, keys.group, '0');
  const pendingOrderId = await idWorker.nextId('seckill');
  const pendingUserId = testUserIds[28];
  const pendingCode = 'MOCK-STEAM-730-001';
  await redis.eval(
    "return redis.call('XADD', KEYS[1], '*', 'orderId', ARGV[1], 'campaignId', ARGV[2], 'userId', ARGV[3], 'code', ARGV[4])",
    [keys.stream],
    [pendingOrderId, campaignId, pendingUserId, pendingCode],
  );
  const manualReader = redis.createBlockingClient();
  await manualReader.connect();
  try {
    await manualReader.xreadgroup(
      'GROUP',
      keys.group,
      consumer.getConsumerName(),
      'COUNT',
      1,
      'STREAMS',
      keys.stream,
      '>',
    );
  } finally {
    redis.releaseBlockingClient(manualReader);
  }

  assert.equal(await redis.xpendingSummary(keys.stream, keys.group), 1);

  const recoveredCount = await consumer.processPendingOnce();
  assert.equal(recoveredCount, 1);
  assert.equal(await redis.xpendingSummary(keys.stream, keys.group), 0);

  const orderRow = await db.query(
    'SELECT id::text AS id, user_id, code FROM steam_forum.seckill_orders WHERE id = $1',
    [pendingOrderId],
  );
  assert.equal(orderRow.rows.length, 1);
  assert.equal(orderRow.rows[0].user_id, pendingUserId);
  assert.equal(orderRow.rows[0].code, pendingCode);
});

test('PostgreSQL serializes stock allocation and enforces one code per user', async () => {
  await app.get(SeckillOrderConsumer).stop();
  await db.query('DELETE FROM steam_forum.seckill_orders WHERE campaign_id = $1', [campaignId]);
  await db.query(
    'UPDATE steam_forum.seckill_codes SET claimed_by = NULL, claimed_at = NULL WHERE campaign_id = $1',
    [campaignId],
  );
  const store = app.get(PostgresSeckillStore);
  const primaryUserId = testUserIds[30];
  const first = await store.claim(primaryUserId);
  assert.equal(first.status, 'claimed');

  const repeated = await Promise.all(Array.from({ length: 20 }, () => store.claim(primaryUserId)));
  assert.equal(repeated.filter(result => result.status === 'already_claimed').length, 20);
  assert.ok(repeated.every(result => result.code === first.code));

  const attempts = await Promise.all(testUserIds.slice(31, 64).map(id => store.claim(id)));
  assert.equal(attempts.filter(result => result.status === 'claimed').length, 19);
  assert.equal(attempts.filter(result => result.status === 'sold_out').length, 14);
  const successfulCodes = [first.code, ...attempts.filter(result => result.code).map(result => result.code)];
  assert.equal(successfulCodes.length, 20);
  assert.equal(new Set(successfulCodes).size, 20);

  const persisted = await db.query(
    'SELECT count(*)::int AS claimed FROM steam_forum.seckill_codes WHERE campaign_id = $1 AND claimed_by IS NOT NULL',
    [campaignId],
  );
  assert.equal(persisted.rows[0].claimed, 20);
});
