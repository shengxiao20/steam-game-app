import { readFile } from 'node:fs/promises';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { createGameFixture, testDatabaseUrl } from './database-fixture.mjs';

const config = readConfig({ ...process.env, DATABASE_URL: testDatabaseUrl(), NODE_ENV: 'test',
  API_PORT: '3101', APP_ORIGIN: 'http://localhost:3100', COOKIE_SECURE: 'false' });
const fixture = await createGameFixture();
try {
  await fixture.client.query('BEGIN');
  await fixture.client.query(await readFile(new URL('../data/001_forum.sql', import.meta.url), 'utf8'));
  await fixture.client.query(await readFile(new URL('../data/002_game_indexes.sql', import.meta.url), 'utf8'));
  await fixture.client.query(await readFile(new URL('../data/003_dataset.sql', import.meta.url), 'utf8'));
  await fixture.client.query(await readFile(new URL('../data/004_source_reviews.sql', import.meta.url), 'utf8'));
  await fixture.client.query('UPDATE steam_forum.game_steam_review_stats SET review_score_code=NULL, review_score_description=NULL');
  await fixture.client.query(await readFile(new URL('../data/005_schema_cleanup.sql', import.meta.url), 'utf8'));
  await fixture.client.query(await readFile(new URL('../data/006_restore_review_score_description.sql', import.meta.url), 'utf8'));
  await fixture.client.query('COMMIT');
} catch (error) {
  await fixture.client.query('ROLLBACK');
  await fixture.dispose();
  throw error;
}
const app = await createApp(config);
await app.listen(config.port, config.host);
async function shutdown() {
  await app.close();
  await fixture.dispose();
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
console.log('Isolated browser-test API ready on port 3101');
