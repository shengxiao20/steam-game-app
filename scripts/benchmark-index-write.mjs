import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import pg from 'pg';

const { Pool } = pg;
const root = dirname(dirname(fileURLToPath(import.meta.url)));

const BENCH_SCHEMA = 'bench_idx_write_tmp';
const BENCH_TABLE = `${BENCH_SCHEMA}.games_bench`;

const SEQ_INSERT_COUNT = 5000;
const CONCURRENT_INSERT_COUNT = 10000;
const CONCURRENCY = 50;
const POOL_SIZE = 10;
const BULK_INSERT_ROWS = 5000;
const BULK_INSERT_ROUNDS = 3;
const COND_DELETE_BATCHES = 100;
const COND_DELETE_ROWS_PER_BATCH = 5;

const WORDS = [
  'Chronicles', 'Shadow', 'Kingdom', 'Odyssey', 'Frontier', 'Galactic',
  'Legends', 'Tactics', 'Horizon', 'Vanguard', 'Dungeon', 'Alchemy',
  'Cyber', 'Eclipse', 'Rift', 'Empire', 'Voyager', 'Sanctuary',
  'Mechanica', 'Valor', 'Tempest', 'Citadel', 'Starlight', 'Outpost',
];

async function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envText = await readFile(join(root, '.env'), 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('DATABASE_URL=')) {
      return trimmed.slice('DATABASE_URL='.length).trim();
    }
  }
  throw new Error('DATABASE_URL not found in environment or .env');
}

function makeGameName(seed, tag = '') {
  const w1 = WORDS[seed % WORDS.length];
  const w2 = WORDS[(seed * 7 + 3) % WORDS.length];
  const w3 = WORDS[(seed * 13 + 5) % WORDS.length];
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'HD', 'DX'][seed % 8];
  return tag
    ? `${w1} of ${w2} ${tag} ${w3} ${roman}`
    : `${w1} of ${w2}: ${w3} ${roman} #${seed}`;
}

function makeReleaseDate(seed) {
  const year = 2005 + (seed % 21);
  const month = String(1 + ((seed * 3) % 12)).padStart(2, '0');
  const day = String(1 + ((seed * 5) % 28)).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function makeRows(startAppId, count, tagFn = null) {
  const rows = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const appId = startAppId + i;
    const tag = tagFn ? tagFn(i) : '';
    rows[i] = {
      steam_appid: appId,
      name: makeGameName(i + startAppId, tag),
      is_released: true,
      release_date: makeReleaseDate(i + startAppId),
      achievement_count: i % 80,
      is_free: i % 5 === 0,
      source_price: (i % 60).toFixed(2),
      metacritic_score: 50 + (i % 50),
    };
  }
  return rows;
}

function summarize(latenciesMs, totalWallMs, opsCount) {
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const pick = (p) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return sorted[idx];
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    ops: opsCount,
    totalMs: Number(totalWallMs.toFixed(1)),
    opsPerSec: Number(((opsCount / totalWallMs) * 1000).toFixed(1)),
    avgMs: Number((sum / sorted.length).toFixed(3)),
    p50Ms: Number(pick(0.5).toFixed(3)),
    p95Ms: Number(pick(0.95).toFixed(3)),
    p99Ms: Number(pick(0.99).toFixed(3)),
  };
}

async function runConcurrent(items, concurrency, fn) {
  const latencies = new Array(items.length);
  let nextIndex = 0;
  const wallStart = performance.now();

  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= items.length) break;
      const t0 = performance.now();
      await fn(items[idx], idx);
      latencies[idx] = performance.now() - t0;
    }
  });

  await Promise.all(workers);
  const wallMs = performance.now() - wallStart;
  return summarize(latencies, wallMs, items.length);
}

const INSERT_SQL = `
  INSERT INTO ${BENCH_TABLE}
    (steam_appid, name, is_released, release_date, achievement_count,
     is_free, source_price, metacritic_score, import_batch_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
`;

const BULK_INSERT_SQL = `
  INSERT INTO ${BENCH_TABLE}
    (steam_appid, name, is_released, release_date, achievement_count,
     is_free, source_price, metacritic_score, import_batch_id)
  SELECT * FROM unnest(
    $1::int[],
    $2::text[],
    $3::boolean[],
    $4::date[],
    $5::int[],
    $6::boolean[],
    $7::numeric[],
    $8::smallint[],
    $9::uuid[]
  )
`;

async function bulkInsertRows(pool, rows, batchId) {
  await pool.query(BULK_INSERT_SQL, [
    rows.map((r) => r.steam_appid),
    rows.map((r) => r.name),
    rows.map((r) => r.is_released),
    rows.map((r) => r.release_date),
    rows.map((r) => r.achievement_count),
    rows.map((r) => r.is_free),
    rows.map((r) => r.source_price),
    rows.map((r) => r.metacritic_score),
    rows.map(() => batchId),
  ]);
}

async function prepareTable(pool, groupKey) {
  await pool.query(`DROP SCHEMA IF EXISTS ${BENCH_SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${BENCH_SCHEMA}`);
  await pool.query(`
    CREATE TABLE ${BENCH_TABLE} (LIKE steam_forum.games INCLUDING DEFAULTS INCLUDING CONSTRAINTS)
  `);
  await pool.query(`
    INSERT INTO ${BENCH_TABLE} SELECT * FROM steam_forum.games
  `);
  await pool.query(`
    ALTER TABLE ${BENCH_TABLE} ADD PRIMARY KEY (steam_appid)
  `);

  if (groupKey === 'B' || groupKey === 'C') {
    await pool.query(`
      CREATE INDEX bench_name_appid_idx
      ON ${BENCH_TABLE} (name ASC, steam_appid ASC)
    `);
    await pool.query(`
      CREATE INDEX bench_release_appid_idx
      ON ${BENCH_TABLE} (release_date DESC NULLS LAST, steam_appid ASC)
    `);
  }

  if (groupKey === 'C') {
    await pool.query(`
      CREATE INDEX bench_name_trgm_idx
      ON ${BENCH_TABLE} USING gin (name steam_forum.gin_trgm_ops)
    `);
  }

  await pool.query(`VACUUM ANALYZE ${BENCH_TABLE}`);
}

async function getSizes(pool) {
  const res = await pool.query(`
    SELECT
      pg_relation_size('${BENCH_TABLE}')::bigint AS table_bytes,
      pg_indexes_size('${BENCH_TABLE}')::bigint AS indexes_bytes,
      count(*)::int AS row_count
    FROM ${BENCH_TABLE}
  `);
  const row = res.rows[0];
  return {
    tableMB: Number((Number(row.table_bytes) / (1024 * 1024)).toFixed(2)),
    indexesMB: Number((Number(row.indexes_bytes) / (1024 * 1024)).toFixed(2)),
    rowCount: row.row_count,
  };
}

async function runGroup(pool, groupKey, label, batchId, baseCount) {
  console.error(`\n>>> Preparing Group ${groupKey}: ${label} ...`);
  await prepareTable(pool, groupKey);
  const initialSizes = await getSizes(pool);
  assert.equal(initialSizes.rowCount, baseCount, `Group ${groupKey} initial row count mismatch`);

  // 1. Sequential single-row INSERT (5,000 rows)
  const seqRows = makeRows(90_000_001, SEQ_INSERT_COUNT);
  const seqLatencies = new Array(seqRows.length);
  const seqClient = await pool.connect();
  let seqWallMs;
  try {
    const tStart = performance.now();
    for (let i = 0; i < seqRows.length; i += 1) {
      const r = seqRows[i];
      const t0 = performance.now();
      await seqClient.query(INSERT_SQL, [
        r.steam_appid, r.name, r.is_released, r.release_date,
        r.achievement_count, r.is_free, r.source_price,
        r.metacritic_score, batchId,
      ]);
      seqLatencies[i] = performance.now() - t0;
    }
    seqWallMs = performance.now() - tStart;
  } finally {
    seqClient.release();
  }
  const seqInsert = summarize(seqLatencies, seqWallMs, seqRows.length);

  // 2. Concurrent single-row INSERT (50 workers, 10 pool connections, 5,000 rows)
  const concRows = makeRows(91_000_001, CONCURRENT_INSERT_COUNT);
  const concInsert = await runConcurrent(concRows, CONCURRENCY, async (r) => {
    await pool.query(INSERT_SQL, [
      r.steam_appid, r.name, r.is_released, r.release_date,
      r.achievement_count, r.is_free, r.source_price,
      r.metacritic_score, batchId,
    ]);
  });

  // Verify count after seq + conc inserts
  const afterInsertCount = (await pool.query(`SELECT count(*)::int AS cnt FROM ${BENCH_TABLE}`)).rows[0].cnt;
  assert.equal(afterInsertCount, baseCount + SEQ_INSERT_COUNT + CONCURRENT_INSERT_COUNT);

  // 3. Bulk INSERT (3 rounds x 5,000 rows)
  const bulkRoundMs = [];
  for (let round = 0; round < BULK_INSERT_ROUNDS; round += 1) {
    const bulkRows = makeRows(92_000_001 + round * BULK_INSERT_ROWS, BULK_INSERT_ROWS);
    const t0 = performance.now();
    await bulkInsertRows(pool, bulkRows, batchId);
    bulkRoundMs.push(performance.now() - t0);
  }
  const bulkTotalMs = bulkRoundMs.reduce((a, b) => a + b, 0);
  const bulkTotalRows = BULK_INSERT_ROWS * BULK_INSERT_ROUNDS;
  const bulkInsert = {
    rounds: BULK_INSERT_ROUNDS,
    rowsPerRound: BULK_INSERT_ROWS,
    roundMs: bulkRoundMs.map((v) => Number(v.toFixed(1))),
    avgRoundMs: Number((bulkTotalMs / BULK_INSERT_ROUNDS).toFixed(1)),
    rowsPerSec: Number(((bulkTotalRows / bulkTotalMs) * 1000).toFixed(1)),
  };

  // 4. Concurrent DELETE by Primary Key (50 workers, 10 pool connections, 5,000 rows)
  const pkIds = concRows.map((r) => r.steam_appid);
  const concDeletePk = await runConcurrent(pkIds, CONCURRENCY, async (appId) => {
    const res = await pool.query(`DELETE FROM ${BENCH_TABLE} WHERE steam_appid = $1`, [appId]);
    assert.equal(res.rowCount, 1);
  });

  // 5. Conditional DELETE by non-PK ILIKE (100 queries x 5 matching rows = 500 rows)
  const condRows = makeRows(
    95_000_001,
    COND_DELETE_BATCHES * COND_DELETE_ROWS_PER_BATCH,
    (i) => `BenchDelTag${String(Math.floor(i / COND_DELETE_ROWS_PER_BATCH)).padStart(4, '0')}`,
  );
  await bulkInsertRows(pool, condRows, batchId);
  await pool.query(`ANALYZE ${BENCH_TABLE}`);

  const explainRes = await pool.query(
    `EXPLAIN SELECT steam_appid FROM ${BENCH_TABLE} WHERE name ILIKE '%BenchDelTag0000%'`,
  );
  const condPlan = explainRes.rows.map((r) => r['QUERY PLAN']).join(' | ');

  const condLatencies = new Array(COND_DELETE_BATCHES);
  const condClient = await pool.connect();
  let condWallMs;
  try {
    const tStart = performance.now();
    for (let b = 0; b < COND_DELETE_BATCHES; b += 1) {
      const pattern = `%BenchDelTag${String(b).padStart(4, '0')}%`;
      const t0 = performance.now();
      const res = await condClient.query(`DELETE FROM ${BENCH_TABLE} WHERE name ILIKE $1`, [pattern]);
      condLatencies[b] = performance.now() - t0;
      assert.equal(res.rowCount, COND_DELETE_ROWS_PER_BATCH);
    }
    condWallMs = performance.now() - tStart;
  } finally {
    condClient.release();
  }
  const condDelete = {
    ...summarize(condLatencies, condWallMs, COND_DELETE_BATCHES),
    planSummary: condPlan.includes('Bitmap Index Scan') ? 'Bitmap Index Scan (GIN)' : 'Seq Scan',
  };

  // 6. Post-delete VACUUM cost (shows deferred index cleanup cost in PostgreSQL)
  // Delete the remaining seq + bulk inserted rows first so VACUUM cleans ~20,500 dead tuples
  await pool.query(`DELETE FROM ${BENCH_TABLE} WHERE steam_appid >= 90000000`);
  const finalCount = (await pool.query(`SELECT count(*)::int AS cnt FROM ${BENCH_TABLE}`)).rows[0].cnt;
  assert.equal(finalCount, baseCount, `Group ${groupKey} post-cleanup row count mismatch`);

  const vacStart = performance.now();
  await pool.query(`VACUUM ${BENCH_TABLE}`);
  const vacuumMs = Number((performance.now() - vacStart).toFixed(1));

  return {
    group: groupKey,
    label,
    initialSizes,
    seqInsert,
    concInsert,
    bulkInsert,
    concDeletePk,
    condDelete,
    vacuumMs,
  };
}

async function main() {
  const databaseUrl = await loadDatabaseUrl();
  const pool = new Pool({ connectionString: databaseUrl, max: POOL_SIZE });

  try {
    // Warm up all 10 pool connections so Group A does not pay connection-creation latency
    await Promise.all(Array.from({ length: POOL_SIZE * 2 }, () => pool.query('SELECT 1')));

    const ver = (await pool.query('SHOW server_version')).rows[0].server_version;
    const baseInfo = (await pool.query(`
      SELECT count(*)::int AS cnt, (SELECT id FROM steam_forum.import_batches LIMIT 1) AS batch_id
      FROM steam_forum.games
    `)).rows[0];
    const baseCount = baseInfo.cnt;
    const batchId = baseInfo.batch_id;

    const groups = [
      ['A', '仅主键 (无 002 索引)'],
      ['B', '主键 + 2 个 B-Tree (name, release_date)'],
      ['C', '主键 + 2 个 B-Tree + 1 个 GIN (完整 002 索引)'],
    ];

    const results = [];
    for (const [key, label] of groups) {
      results.push(await runGroup(pool, key, label, batchId, baseCount));
    }

    const report = {
      postgresVersion: ver,
      baseRowCount: baseCount,
      poolSize: POOL_SIZE,
      concurrency: CONCURRENCY,
      results,
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${BENCH_SCHEMA} CASCADE`);
    const verifyOrig = (await pool.query('SELECT count(*)::int AS cnt FROM steam_forum.games')).rows[0].cnt;
    const verifyTmp = (await pool.query(`SELECT to_regnamespace('${BENCH_SCHEMA}') AS ns`)).rows[0].ns;
    console.error(`\n>>> Cleanup verified: tmp schema=${verifyTmp}, steam_forum.games rows=${verifyOrig}`);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
