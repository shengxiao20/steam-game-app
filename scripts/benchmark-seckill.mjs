import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { createApp } = require('../apps/api/dist/app.js');
const { readConfig } = require('../apps/api/dist/config.js');
const { RedisService } = require('../apps/api/dist/redis/redis.service.js');
const { RedisSeckillStore } = require('../apps/api/dist/seckill/redis-seckill.store.js');
const { PostgresSeckillStore } = require('../apps/api/dist/seckill/postgres-seckill.store.js');
const { seckillRedisKeys } = require('../apps/api/dist/seckill/seckill.constants.js');
const { Client } = pg;

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testDatabaseUrl = process.env.FORUM_TEST_DATABASE_URL;
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const appOrigin = 'http://localhost:3000';
const campaignId = 'cs2-free-20';
const virtualUsers = 100;
const attemptsPerUser = 20;
const rounds = 5;
const userIds = Array.from({ length: virtualUsers }, () => randomUUID());
const seckillKeys = testDatabaseUrl ? seckillRedisKeys(testDatabaseUrl) : null;
const redisKeys = seckillKeys
  ? [seckillKeys.pool, seckillKeys.claims, seckillKeys.orders, seckillKeys.ready, seckillKeys.stream]
  : [];
let db;
let createdSchema = false;
let postgresVersion = '';
let redisVersion = 'unknown';

function configuration() {
  if (!testDatabaseUrl) throw new Error('FORUM_TEST_DATABASE_URL is required for the seckill benchmark');
  const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\/+/, ''));
  if (databaseName !== 'steam_forum_test') throw new Error('Benchmark requires the steam_forum_test database');
  return readConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
    API_HOST: '127.0.0.1',
    API_PORT: '3101',
    APP_ORIGIN: appOrigin,
    COOKIE_SECURE: 'false',
    NODE_ENV: 'test',
    REDIS_URL: redisUrl,
  });
}

async function initializeDatabase() {
  db = new Client({ connectionString: testDatabaseUrl });
  await db.connect();
  const databaseName = (await db.query('SELECT current_database() AS name')).rows[0].name;
  if (databaseName !== 'steam_forum_test') throw new Error('Refusing to benchmark outside steam_forum_test');
  const existingSchema = (await db.query("SELECT to_regnamespace('steam_forum') AS schema")).rows[0].schema;
  if (existingSchema) throw new Error('steam_forum_test already contains steam_forum; refusing to overwrite it');
  postgresVersion = (await db.query('SHOW server_version')).rows[0].server_version;

  const schemaSql = await readFile(join(root, 'data/schema.sql'), 'utf8');
  const forumSql = await readFile(join(root, 'data/001_forum.sql'), 'utf8');
  const seckillSql = await readFile(join(root, 'data/007_seckill.sql'), 'utf8');
  const seckillOrdersSql = await readFile(join(root, 'data/008_seckill_orders.sql'), 'utf8');
  createdSchema = true;
  await db.query(schemaSql);
  await db.query(forumSql);
  const batchId = randomUUID();
  await db.query(
    `INSERT INTO steam_forum.import_batches
       (id, source_file, source_sha256, record_count, quality_report)
     VALUES ($1, 'seckill-benchmark-fixture', $2, 1, '{}'::jsonb)`,
    [batchId, 'b'.repeat(64)],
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
  const userRows = userIds.map((_, index) => `($${index * 2 + 1}::uuid, $${index * 2 + 2}, 'benchmark-hash')`).join(',');
  const values = userIds.flatMap((id, index) => [id, `seckill_bench_${String(index).padStart(3, '0')}`]);
  await db.query(`INSERT INTO steam_forum.users (id, username, password_hash) VALUES ${userRows}`, values);
}

function percentile(values, percentage) {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.ceil(ordered.length * percentage) - 1];
}

async function measure(backend) {
  const app = await createApp(configuration());
  try {
    const redis = app.get(RedisService);
    await redis.deleteKeys(redisKeys);
    await db.query('DELETE FROM steam_forum.seckill_orders WHERE campaign_id = $1', [campaignId]);
    await db.query(
      'UPDATE steam_forum.seckill_codes SET claimed_by = NULL, claimed_at = NULL WHERE campaign_id = $1',
      [campaignId],
    );

    const store = backend === 'redis' ? app.get(RedisSeckillStore) : app.get(PostgresSeckillStore);
    const warmed = await store.state(userIds[0]);
    if (warmed.remaining !== 20) throw new Error(`${backend} warm-up expected 20 slots, found ${warmed.remaining}`);
    if (backend === 'redis') {
      const info = String(await redis.eval("return redis.call('INFO', 'server')", []));
      redisVersion = info.match(/redis_version:([^\r\n]+)/)?.[1] ?? redisVersion;
    }

    const latencies = [];
    const outcomes = { claimed: 0, already_claimed: 0, sold_out: 0 };
    const start = performance.now();
    await Promise.all(userIds.map(async (userId) => {
      for (let attempt = 0; attempt < attemptsPerUser; attempt += 1) {
        const requestStart = performance.now();
        const result = await store.claim(userId);
        latencies.push(performance.now() - requestStart);
        outcomes[result.status] += 1;
      }
    }));
    const elapsedMs = performance.now() - start;
    if (backend === 'redis') {
      await store.drainAsyncOrders(5000);
    }
    const finalStatus = await store.state(userIds[0]);
    if (finalStatus.remaining !== 0) throw new Error(`${backend} ended with ${finalStatus.remaining} slots remaining`);
    if (outcomes.claimed !== 20) throw new Error(`${backend} issued ${outcomes.claimed} codes instead of 20`);

    return {
      backend,
      elapsedMs,
      attempts: virtualUsers * attemptsPerUser,
      attemptsPerSecond: virtualUsers * attemptsPerUser / (elapsedMs / 1000),
      p95Ms: percentile(latencies, 0.95),
      outcomes,
      errors: 0,
    };
  } finally {
    await app.get(RedisService).deleteKeys(redisKeys);
    await app.close();
  }
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function row(name, metric, value) { return `| ${name} | ${metric} | ${value} |`; }

try {
  await initializeDatabase();
  const results = [];
  for (let round = 0; round < rounds; round += 1) {
    const backends = round % 2 === 0 ? ['postgres', 'redis'] : ['redis', 'postgres'];
    for (const backend of backends) results.push({ round: round + 1, ...(await measure(backend)) });
  }

  const postgres = results.filter(result => result.backend === 'postgres');
  const redis = results.filter(result => result.backend === 'redis');
  const postgresRate = median(postgres.map(result => result.attemptsPerSecond));
  const redisRate = median(redis.map(result => result.attemptsPerSecond));
  const postgresP95 = median(postgres.map(result => result.p95Ms));
  const redisP95 = median(redis.map(result => result.p95Ms));
  const redisInfo = String(await (async () => {
    const app = await createApp(configuration());
    try { return await app.get(RedisService).eval("return redis.call('INFO', 'server')", []); }
    finally { await app.close(); }
  })());
  redisVersion = redisInfo.match(/redis_version:([^\r\n]+)/)?.[1] ?? redisVersion;

  const detailRows = results.map(result =>
    `| ${result.round} | ${result.backend} | ${result.attempts} | ${result.elapsedMs.toFixed(2)} | ${result.attemptsPerSecond.toFixed(2)} | ${result.p95Ms.toFixed(2)} | ${result.outcomes.claimed} / ${result.outcomes.already_claimed} / ${result.outcomes.sold_out} | ${result.errors} |`,
  ).join('\n');
  const summaryRows = [
    row('PostgreSQL', '中位领取尝试速率', `${postgresRate.toFixed(2)} req/s`),
    row('Redis', '中位领取尝试速率', `${redisRate.toFixed(2)} req/s`),
    row('Redis / PostgreSQL', '尝试速率倍数', `${(redisRate / postgresRate).toFixed(2)}×`),
    row('PostgreSQL', '中位 P95', `${postgresP95.toFixed(2)} ms`),
    row('Redis', '中位 P95', `${redisP95.toFixed(2)} ms`),
    row('Redis / PostgreSQL', 'P95 延迟比', `${(redisP95 / postgresP95).toFixed(2)}×`),
  ].join('\n');
  const report = `# 秒杀领取存储对比

## 测试设置

- 游戏：Counter-Strike 2（Steam AppID 730）；每轮库存 20 个模拟兑换码。
- 运行环境：${process.platform} ${process.arch}，Node.js ${process.version}，${cpus().length} 个逻辑 CPU；PostgreSQL ${postgresVersion}；Redis ${redisVersion}。
- 数据库连接池：项目 Database 使用 pg.Pool，最大 10 个连接；Redis 使用一个本机连接。
- 工作负载：100 个并发用户，每人顺序发出 20 次领取请求，共 2,000 次调用；5 轮/后端，运行顺序交替。
- 测量范围：分别直接调用 PostgreSQL 与 Redis 库存适配器的 claim 方法，含 PostgreSQL 事务或 Redis Lua EVAL；不含 HTTP、身份认证和浏览器开销。
- 计时前先读取一次库存并完成 Redis 冷启动装载；结果反映预热后的领取速率，不含首次初始化。
- 指标：所有领取请求（成功、重复或售罄）计入尝试速率；P95 为单次存储调用延迟。每轮必须恰好领取 20 份，否则实验失败。

## 中位数对比

| 后端 | 指标 | 结果 |
|---|---|---:|
${summaryRows}

## 每轮数据

速率表示领取尝试/秒；结果列顺序为成功 / 重复 / 售罄。

| 轮次 | 后端 | 调用数 | 耗时 (ms) | 尝试速率 (req/s) | P95 (ms) | 结果 | 错误 |
|---:|---|---:|---:|---:|---:|---:|---:|
${detailRows}

## 结果边界

- 每轮只发出 20 个唯一兑换码；其余请求得到重复领取或售罄结果。
- 这是本机、同一进程的存储路径基准，不代表不同硬件、网络拓扑、持久化策略或真实用户请求的结果。
- Redis 库存保存在 Redis 键中；Redis 重启或清空会影响活动状态。生产活动需配置 Redis 持久化并设计故障恢复。
`;
  const reportPath = join(root, 'benchmarks', 'seckill-redis-comparison.md');
  await writeFile(reportPath, report);
  console.log(report);
} finally {
  if (db) {
    if (createdSchema) await db.query('DROP SCHEMA IF EXISTS steam_forum CASCADE');
    await db.end();
  }
}
