import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpus, platform, release } from 'node:os';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { Database } from '../apps/api/dist/database.js';

const [phase, output] = process.argv.slice(2);
if (process.argv.length !== 4 || !['before', 'after'].includes(phase) || !output) {
  throw new Error('Usage: benchmark-search.mjs <before|after> <new-output.json>');
}
const cases = [
  { name: 'selective', search: 'Counter' },
  { name: 'broad', search: 'the' },
  { name: 'two-characters', search: 'te' },
  { name: 'no-match', search: 'zzzzzzzzzz' },
];
const levels = [1, 10, 50, 100];
const requestsPerUser = 20;
const warmupPerUser = 2;
const round = value => Number(value.toFixed(3));
function statistics(values) {
  assert.ok(values.length > 0);
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return { count: sorted.length, minMs: round(sorted[0]),
    meanMs: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
    p50Ms: round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
    p95Ms: round(sorted[Math.ceil(sorted.length * .95) - 1]),
    p99Ms: round(sorted[Math.ceil(sorted.length * .99) - 1]), maxMs: round(sorted.at(-1)) };
}
const config = readConfig(process.env);
const url = new URL(config.databaseUrl);
assert.equal(url.searchParams.has('options'), false, 'Existing database options need explicit review');
url.searchParams.set('options', '-c default_transaction_read_only=on');
config.databaseUrl = url.toString();
const app = await createApp(config);
app.useLogger(false);
const db = app.get(Database);
const query = db.query.bind(db);
let measurement;
db.query = async (sql, values = []) => {
  const current = measurement;
  const parameters = [...values];
  const start = performance.now();
  try { return await query(sql, values); }
  finally {
    if (current) {
      const bucket = /^\s*SELECT count\(\*\)/i.test(sql) ? current.count : current.page;
      bucket.latencies.push(performance.now() - start);
      bucket.sql = sql;
      bucket.values = parameters;
    }
  }
};
try {
  const [database] = await query(`SELECT current_database() AS name, version() AS version,
    current_setting('work_mem') AS work_mem, current_setting('default_transaction_read_only') AS read_only,
    (SELECT count(*)::integer FROM steam_forum.games) AS games`);
  assert.equal(database.read_only, 'on');
  const migrations = await query('SELECT version,sha256 FROM steam_forum.schema_migrations ORDER BY version');
  assert.equal(migrations.some(row => row.version === '002_game_indexes'), phase === 'after', 'Benchmark phase does not match applied migrations');
  const indexes = await query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='steam_forum' AND tablename IN ('games','game_steam_review_stats') ORDER BY indexname");
  const extensions = await query("SELECT extname,extversion FROM pg_extension WHERE extname='pg_trgm'");
  const serviceSource = await readFile(new URL('../apps/api/src/games/games.service.ts', import.meta.url));
  const databaseSource = await readFile(new URL('../apps/api/src/database.ts', import.meta.url));
  await app.listen(0, '127.0.0.1');
  const base = `${await app.getUrl()}/api`;
  const results = [], plans = [];
  let scenario = 0;
  for (const virtualUsers of levels) for (const test of cases) {
    const scenarioId = scenario++;
    const path = `/games?limit=24&search=${encodeURIComponent(test.search)}`;
    let snapshot;
    async function request(user) {
      const start = performance.now();
      const response = await fetch(`${base}${path}`, { headers: { 'x-forwarded-for': `198.18.${scenarioId}.${user + 1}` } });
      const buffer = await response.arrayBuffer();
      const elapsed = performance.now() - start;
      assert.equal(response.status, 200, `${test.name}: user ${user}, HTTP ${response.status}`);
      const body = JSON.parse(Buffer.from(buffer).toString());
      snapshot = body;
      return elapsed;
    }
    // Stable virtual-user identities keep the application's rate limiter enabled.
    await Promise.all(Array.from({ length: virtualUsers }, async (_, user) => {
      for (let count = 0; count < warmupPerUser; count++) await request(user);
    }));
    const count = { latencies: [] }, page = { latencies: [] };
    measurement = { count, page };
    const start = performance.now();
    const batches = await Promise.all(Array.from({ length: virtualUsers }, async (_, user) => {
      const latencies = [];
      for (let index = 0; index < requestsPerUser; index++) latencies.push(await request(user));
      return latencies;
    }));
    const elapsedMs = performance.now() - start;
    measurement = undefined;
    const latencies = batches.flat();
    assert.equal(count.latencies.length, latencies.length);
    assert.equal(page.latencies.length, latencies.length);
    const result = { case: test.name, path, virtualUsers, requests: latencies.length,
      errors: 0, elapsedMs: round(elapsedMs), requestsPerSecond: round(latencies.length * 1000 / elapsedMs),
      http: statistics(latencies), sqlCount: statistics(count.latencies), sqlPage: statistics(page.latencies),
      snapshot, samples: { httpMs: latencies.map(round), sqlCountMs: count.latencies.map(round), sqlPageMs: page.latencies.map(round) } };
    results.push(result);
    console.log(`${phase}: ${test.name}, users=${virtualUsers}, p95=${result.http.p95Ms}ms, throughput=${result.requestsPerSecond}/s`);
    if (virtualUsers === 1) for (const [kind, statement] of [['count', count], ['page', page]]) {
      const rows = await query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.sql}`, statement.values);
      plans.push({ case: test.name, kind, sql: statement.sql, values: statement.values, explain: rows[0]['QUERY PLAN'][0] });
    }
  }
  const report = { phase, measuredAt: new Date().toISOString(),
    codeRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    gamesServiceSha256: createHash('sha256').update(serviceSource).digest('hex'),
    databaseSourceSha256: createHash('sha256').update(databaseSource).digest('hex'),
    machine: { platform: platform(), release: release(), cpu: cpus()[0].model, logicalCpus: cpus().length, node: process.version },
    method: { levels, requestsPerUser, warmupPerUser, limit: 24, applicationPoolMax: 10,
      transport: 'isolated loopback NestJS; closed-loop concurrent HTTP workers; no account creation',
      rateLimiter: 'enabled; stable benchmark IP per virtual user; distinct identities per scenario',
      sqlTiming: 'database call duration, including connection-pool wait; not PostgreSQL execution time alone',
      scope: 'warm cache; same real game data; excludes Nuxt rendering, login and registration; fails on non-200 responses' },
    database, migrations, indexes, extensions, results, plans };
  const file = resolve(output);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(`Saved ${file}; ${results.reduce((sum, result) => sum + result.requests, 0)} measured requests, zero errors.`);
} finally { measurement = undefined; db.query = query; await app.close(); }
