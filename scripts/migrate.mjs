import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const sql = await readFile(new URL('../sql/001_forum.sql', import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(5387203)');
  const before = await client.query('SELECT count(*)::integer AS count FROM steam_forum.games');
  await client.query(sql);
  await client.query('INSERT INTO steam_forum.schema_migrations(version, sha256) VALUES ($1, $2)',
    ['001_forum', createHash('sha256').update(sql).digest('hex')]);
  const after = await client.query('SELECT count(*)::integer AS count FROM steam_forum.games');
  if (before.rows[0].count !== after.rows[0].count) throw new Error('Game row count changed');
  await client.query('COMMIT');
  console.log(`Applied 001_forum. Existing game rows unchanged: ${after.rows[0].count}.`);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
