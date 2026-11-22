import { readFile } from 'node:fs/promises';
import pg from 'pg';

export function testDatabaseUrl() {
  if (!process.env.FORUM_TEST_DATABASE_URL) throw new Error('FORUM_TEST_DATABASE_URL is required');
  const url = new URL(process.env.FORUM_TEST_DATABASE_URL);
  if (url.pathname !== '/steam_forum_test') throw new Error('Tests require a separate database named steam_forum_test');
  return url.toString();
}
export async function createGameFixture() {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    if ((await client.query('SELECT current_database() AS name')).rows[0].name !== 'steam_forum_test') {
      throw new Error('Refusing to run tests outside steam_forum_test');
    }
    if ((await client.query("SELECT to_regnamespace('steam_forum') AS name")).rows[0].name !== null) {
      throw new Error('Refusing to replace an existing test schema. Do not run API and browser tests concurrently.');
    }
    await client.query('BEGIN');
    try {
      await client.query(await readFile(new URL('../data/schema.sql', import.meta.url), 'utf8'));
      await client.query(await readFile(new URL('./fixtures/games.sql', import.meta.url), 'utf8'));
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  } catch (error) { await client.end(); throw error; }
  return {
    client,
    async dispose() {
      // This function is returned only after this process has created the isolated test schema.
      await client.query('DROP SCHEMA steam_forum CASCADE');
      await client.end();
    },
  };
}
