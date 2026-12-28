import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const databaseUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const migrations = [
  { version: '009_user_library', file: join(projectRoot, 'data', '009_user_library.sql') },
  { version: '010_library_indexes', file: join(projectRoot, 'data', '010_library_indexes.sql') },
];

const client = new Client({ connectionString: databaseUrl });
await client.connect();
try {
  for (const migration of migrations) {
    const sql = (await readFile(migration.file, 'utf8')).replace(/\r\n/g, '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    await client.query('BEGIN');
    try {
      const applied = await client.query(
        'SELECT sha256 FROM steam_forum.schema_migrations WHERE version = $1',
        [migration.version],
      );
      if (applied.rows[0]) {
        if (applied.rows[0].sha256 !== checksum) {
          throw new Error(`Migration ${migration.version} checksum does not match the applied file`);
        }
        await client.query('COMMIT');
        console.log(`Migration ${migration.version} is already applied.`);
      } else {
        await client.query(sql);
        await client.query(
          'INSERT INTO steam_forum.schema_migrations (version, sha256) VALUES ($1, $2)',
          [migration.version, checksum],
        );
        await client.query('COMMIT');
        console.log(`Applied migration ${migration.version}.`);
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await client.end();
}
