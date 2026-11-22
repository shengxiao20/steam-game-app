import pg from 'pg';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const [beforeFile, outputFile] = process.argv.slice(2);
if (process.argv.length !== 4 || !process.env.DATABASE_URL) {
  throw new Error('Usage: verify-game-pagination.mjs <before-benchmark.json> <new-output.json>; DATABASE_URL is required');
}
const before = JSON.parse(await readFile(beforeFile, 'utf8'));
assert.equal(before.phase, 'before');
const reference = before.plans.find(plan => plan.case === 'selective' && plan.kind === 'page');
assert.ok(reference);
const start = reference.sql.indexOf(' FROM steam_forum.games');
const end = reference.sql.indexOf(' WHERE ', start);
assert.ok(start > 7 && end > start);
const fields = reference.sql.slice(7, start);
const from = reference.sql.slice(start + 1, end);
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.searchParams.has('options'), false);
url.searchParams.set('options', '-c default_transaction_read_only=on');
const client = new pg.Client({ connectionString: url.toString() });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const results = [];
  for (const [sort, order] of Object.entries({ reviews: 's.total_reviews DESC', name: 'g.name ASC', release: 'g.release_date DESC NULLS LAST' })) {
    const previous = (await client.query(`SELECT ${fields} ${from} ORDER BY ${order}, g.steam_appid ASC`)).rows;
    const current = (await client.query(`WITH page_keys AS MATERIALIZED (
      SELECT g.steam_appid ${from} ORDER BY ${order},g.steam_appid ASC LIMIT $1 OFFSET 0
    ) SELECT ${fields} FROM page_keys p JOIN steam_forum.games g ON g.steam_appid=p.steam_appid
      JOIN steam_forum.game_steam_review_stats s ON s.steam_appid=p.steam_appid
      ORDER BY ${order},g.steam_appid ASC`, [previous.length])).rows;
    assert.deepEqual(current, previous, `${sort}: ordered game rows changed`);
    results.push({ sort, rows: current.length, sha256: createHash('sha256').update(JSON.stringify(current)).digest('hex') });
  }
  await client.query('COMMIT');
  const output = resolve(outputFile);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ measuredAt: new Date().toISOString(),
    scope: 'All joined game rows, all API fields, all three sort orders, one read-only repeatable-read snapshot',
    results }, null, 2) + '\n', { flag: 'wx' });
  console.log(`All game rows and sort orders match; saved ${output}.`);
} catch (error) { await client.query('ROLLBACK'); throw error; }
finally { await client.end(); }
