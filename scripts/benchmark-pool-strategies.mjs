import pg from 'pg';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { cpus, platform, release } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { Database } from '../apps/api/dist/database.js';
import { createIsolatedPostgres } from './bench/isolated-postgres.mjs';
import { createUnpooledQuery } from './bench/unpooled-query.mjs';

const [outputDirectory] = process.argv.slice(2);
if (process.argv.length !== 3 || !outputDirectory) throw new Error('Usage: benchmark-pool-strategies.mjs <new-output-directory>');
const output = resolve(outputDirectory);
await mkdir(output, { recursive: false });
const cases = [{ name: 'selective', search: 'Counter' }, { name: 'broad', search: 'the' },
  { name: 'two-characters', search: 'te' }, { name: 'no-match', search: 'zzzzzzzzzz' }];
const groups = [{ name: 'no-pool-original-indexes', pool: false, addedIndexes: false },
  { name: 'pool-original-indexes', pool: true, addedIndexes: false },
  { name: 'pool-added-indexes', pool: true, addedIndexes: true }];
const levels = [1, 10, 50, 100], requestsPerUser = 20, warmupPerUser = 2;
const round = value => Number(value.toFixed(3));
function statistics(values) {
  if (values.length === 0) return null; // No successful samples is not a zero-latency result.
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return { count: sorted.length, meanMs: round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    minMs: round(sorted[0]), p50Ms: round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
    p95Ms: round(sorted[Math.ceil(sorted.length * .95) - 1]), p99Ms: round(sorted[Math.ceil(sorted.length * .99) - 1]), maxMs: round(sorted.at(-1)) };
}
const abort = new AbortController();
const cancelled = () => abort.abort(new Error('Benchmark interrupted; results must not be reported as complete'));
process.once('SIGINT', cancelled); process.once('SIGTERM', cancelled);
let instance, app, completed = false;
const snapshots = new Map();
try {
  instance = await createIsolatedPostgres(process.env.DATABASE_URL);
  abort.signal.throwIfAborted();
  await writeFile(join(output, 'environment.json'), JSON.stringify(instance.metadata, null, 2) + '\n', { flag: 'wx' });
  const connection = new URL(instance.connectionString);
  connection.searchParams.set('options', '-c default_transaction_read_only=on');
  const reports = [];
  const serviceSource = await readFile(new URL('../apps/api/src/games/games.service.ts', import.meta.url));
  const serviceHash = createHash('sha256').update(serviceSource).digest('hex');
  for (const group of groups) {
    abort.signal.throwIfAborted();
    if (group.addedIndexes) {
      const admin = new pg.Client({ connectionString: instance.connectionString }); await admin.connect();
      try {
        await admin.query('BEGIN');
        const migration = await readFile(new URL('../data/002_game_indexes.sql', import.meta.url), 'utf8');
        await admin.query(migration);
        await admin.query('INSERT INTO steam_forum.schema_migrations(version,sha256) VALUES($1,$2)',
          ['002_game_indexes', createHash('sha256').update(migration).digest('hex')]);
        await admin.query('COMMIT'); await admin.query('CHECKPOINT');
      } catch (error) { await admin.query('ROLLBACK'); throw error; }
      finally { await admin.end(); }
    }
    app = await createApp(readConfig({ ...process.env, DATABASE_URL: connection.toString() }));
    app.useLogger(false);
    const db = app.get(Database);
    let driver;
    if (!group.pool) {
      // Close the unused startup pool; no pooled connection remains during this group.
      await db.onModuleDestroy();
      driver = createUnpooledQuery(() => new pg.Client({ connectionString: connection.toString(), connectionTimeoutMillis: 5000 }));
      db.query = driver.query;
      db.onModuleDestroy = async () => {
        while (driver.active.size > 0) await delay(10);
        assert.equal(driver.metrics.open, 0);
      };
    }
    const query = db.query.bind(db);
    const indexes = await query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='steam_forum' AND tablename IN ('games','game_steam_review_stats') ORDER BY indexname");
    assert.equal(indexes.some(index => index.indexname === 'games_name_trgm_idx'), group.addedIndexes);
    const [database] = await query(`SELECT current_database() AS name,current_setting('default_transaction_read_only') AS read_only,
      current_setting('max_connections') AS max_connections,(SELECT count(*)::integer FROM steam_forum.games) AS games`);
    assert.equal(database.name, 'steam_forum_test'); assert.equal(database.read_only, 'on');
    assert.equal(database.games, instance.metadata.counts.games);
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/api`;
    let measurement;
    db.query = async (sql, values = []) => {
      const current = measurement, started = performance.now();
      const kind = /^\s*SELECT count\(\*\)/i.test(sql) ? 'count' : 'page';
      try { return await query(sql, values); }
      catch (error) {
        if (current) current.sqlErrors.push({ kind, code: String(error.code), message: error.message });
        throw error;
      } finally { if (current) current[kind].push(performance.now() - started); }
    };
    const results = [];
    let scenario = 0;
    for (const virtualUsers of levels) for (const test of cases) {
      abort.signal.throwIfAborted();
      const scenarioId = scenario++, path = `/games?limit=24&search=${encodeURIComponent(test.search)}`;
      let snapshot = null;
      async function request(user) {
        abort.signal.throwIfAborted();
        const start = performance.now();
        try {
          const response = await fetch(base + path, { headers: { 'x-forwarded-for': `198.18.${scenarioId}.${user + 1}` }, signal: AbortSignal.any([abort.signal]) });
          const buffer = await response.arrayBuffer(), elapsedMs = performance.now() - start;
          if (response.status === 200) {
            const body = JSON.parse(Buffer.from(buffer).toString());
            if (snapshots.has(test.name)) assert.deepEqual(body, snapshots.get(test.name), `${group.name}: ${test.name} results changed`);
            else snapshots.set(test.name, body);
            snapshot = body;
          }
          return { status: response.status, elapsedMs };
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error;
          abort.signal.throwIfAborted();
          return { status: 0, elapsedMs: performance.now() - start, error: error.message };
        }
      }
      const warmup = (await Promise.all(Array.from({ length: virtualUsers }, async (_, user) => {
        const rows = []; for (let count = 0; count < warmupPerUser; count++) rows.push(await request(user)); return rows;
      }))).flat();
      measurement = { count: [], page: [], sqlErrors: [] };
      const current = measurement, connectionsBefore = driver ? driver.metrics.attempts : null;
      const start = performance.now();
      const samples = (await Promise.all(Array.from({ length: virtualUsers }, async (_, user) => {
        const rows = []; for (let count = 0; count < requestsPerUser; count++) rows.push(await request(user)); return rows;
      }))).flat();
      const elapsedMs = performance.now() - start;
      measurement = undefined;
      const successes = samples.filter(row => row.status === 200), failures = samples.filter(row => row.status !== 200);
      const statusCounts = {}; for (const row of samples) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
      const sqlErrorCounts = {}; for (const row of current.sqlErrors) sqlErrorCounts[row.code] = (sqlErrorCounts[row.code] ?? 0) + 1;
      const result = { case: test.name, path, virtualUsers, requests: samples.length, successfulRequests: successes.length,
        errors: failures.length, errorRatePercent: round(failures.length * 100 / samples.length),
        elapsedMs: round(elapsedMs), successfulRequestsPerSecond: round(successes.length * 1000 / elapsedMs),
        attemptedRequestsPerSecond: round(samples.length * 1000 / elapsedMs),
        httpSuccessful: statistics(successes.map(row => row.elapsedMs)), httpAllIncludingErrors: statistics(samples.map(row => row.elapsedMs)),
        sqlCountCall: statistics(current.count), sqlPageCall: statistics(current.page), statusCounts, sqlErrorCounts,
        sqlErrorExamples: current.sqlErrors.slice(0, 3), warmupRequests: warmup.length,
        warmupErrors: warmup.filter(row => row.status !== 200).length, newConnectionAttempts: driver ? driver.metrics.attempts - connectionsBefore : null,
        snapshot, samples: samples.map(row => ({ ...row, elapsedMs: round(row.elapsedMs) })) };
      results.push(result);
      console.log(`${group.name}: ${test.name}, users=${virtualUsers}, success=${successes.length}/${samples.length}, rps=${result.successfulRequestsPerSecond}, p95=${result.httpSuccessful?.p95Ms}`);
    }
    const report = { group, measuredAt: new Date().toISOString(), codeRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      gamesServiceSha256: serviceHash, machine: { platform: platform(), release: release(), cpu: cpus()[0].model, logicalCpus: cpus().length, node: process.version },
      method: { levels, requestsPerUser, warmupPerUser, limit: 24, sql: 'identical current GamesService in all three groups',
        connectionMode: group.pool ? 'pool max 10' : 'new Client per SQL; close before returning; no pooled fallback',
        scope: 'warm cache, isolated private PostgreSQL; current SQL; original indexes retained; no real user accounts',
        errors: 'success throughput and successful latency exclude failed requests; failures are separately retained; no retries' },
      database, indexes, unpooledMetrics: driver ? driver.metrics : null, results };
    await writeFile(join(output, `${group.name}.json`), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    reports.push(report);
    db.query = query;
    await app.close(); app = undefined;
  }
  const rows = reports.flatMap(report => report.results.map(result => ({ group: report.group.name, case: result.case,
    virtualUsers: result.virtualUsers, requests: result.requests, successRequests: result.successfulRequests,
    successRequestsPerSecond: result.successfulRequestsPerSecond, errors: result.errors, errorRatePercent: result.errorRatePercent,
    p50Ms: result.httpSuccessful?.p50Ms ?? '', p95Ms: result.httpSuccessful?.p95Ms ?? '', maxMs: result.httpSuccessful?.maxMs ?? '' })));
  const columns = Object.keys(rows[0]), quote = value => `"${String(value).replace(/"/g, '""')}"`;
  await writeFile(join(output, 'comparison.csv'), [columns.map(quote).join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))].join('\n') + '\n', { flag: 'wx' });
  await writeFile(join(output, 'comparison.json'), JSON.stringify({ measuredAt: new Date().toISOString(),
    notes: ['All three groups use the same current SQL, so these results are a new controlled experiment, not a mixture of older SQL versions.',
      'Original indexes include primary keys, name B-tree and review sorting. Only the third group adds migration 002 indexes.',
      'No pool means connection setup and teardown for each SQL statement, not a pool with an unlimited size.',
      'Failed requests are not counted as successful throughput or as successful latency samples.'], rows }, null, 2) + '\n', { flag: 'wx' });
  completed = true;
} finally {
  if (app) await app.close();
  if (instance) { await instance.cleanup(); await writeFile(join(output, 'cleanup.json'), JSON.stringify({ closed: true, removed: true, benchmarkCompleted: completed, directory: instance.root }) + '\n', { flag: 'wx' }); }
  process.off('SIGINT', cancelled); process.off('SIGTERM', cancelled);
}
