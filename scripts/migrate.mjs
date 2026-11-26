import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const migrations = {
  '001_forum': '../data/001_forum.sql',
  '002_game_indexes': '../data/002_game_indexes.sql',
  '003_dataset': '../data/003_dataset.sql',
  '004_source_reviews': '../data/004_source_reviews.sql',
  '005_schema_cleanup': '../data/005_schema_cleanup.sql',
  '006_restore_review_score_description': '../data/006_restore_review_score_description.sql',
};
const version = process.argv[2];
if (process.argv.length !== 3 || !Object.hasOwn(migrations, version)) {
  throw new Error(`Specify exactly one migration: ${Object.keys(migrations).join(', ')}`);
}
const sql = await readFile(new URL(migrations[version], import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='2min'");
  await client.query('SELECT pg_advisory_xact_lock(5387203)');
  const before = await client.query('SELECT count(*)::integer AS count FROM steam_forum.games');
  await client.query(sql);
  await client.query('INSERT INTO steam_forum.schema_migrations(version, sha256) VALUES ($1, $2)',
    [version, createHash('sha256').update(sql).digest('hex')]);
  const after = await client.query('SELECT count(*)::integer AS count FROM steam_forum.games');
  if (before.rows[0].count !== after.rows[0].count) throw new Error('Game row count changed');
  await client.query('COMMIT');
  console.log(`Applied ${version}. Existing game rows unchanged: ${after.rows[0].count}.`);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
