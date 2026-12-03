import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const migrationPath = join(projectRoot, 'data', '007_seckill.sql');
const sql = await readFile(migrationPath, 'utf8');
const checksum = createHash('sha256').update(sql).digest('hex');
const client = new Client({ connectionString: databaseUrl });

await client.connect();
try {
  await client.query('BEGIN');
  const applied = await client.query(
    'SELECT sha256 FROM steam_forum.schema_migrations WHERE version = $1',
    ['007_seckill'],
  );
  if (applied.rows[0]) {
    if (applied.rows[0].sha256 !== checksum) {
      throw new Error('Migration 007_seckill checksum does not match the applied file');
    }
    await client.query('COMMIT');
    console.log('Migration 007_seckill is already applied.');
  } else {
    await client.query(sql);
    await client.query(
      'INSERT INTO steam_forum.schema_migrations (version, sha256) VALUES ($1, $2)',
      ['007_seckill', checksum],
    );
    await client.query('COMMIT');
    console.log('Applied migration 007_seckill.');
  }
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
