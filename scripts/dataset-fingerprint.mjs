import { createHash } from 'node:crypto';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const tables = {
  import_batches: 'id', raw_games: 'import_batch_id, record_number', games: 'steam_appid',
  game_steam_review_stats: 'steam_appid', companies: 'id', game_companies: 'steam_appid, company_id, role',
  genres: 'id', game_genres: 'steam_appid, genre_id', categories: 'id',
  game_categories: 'steam_appid, category_id', platforms: 'id',
  game_platforms: 'steam_appid, platform_id', game_additional_content: 'steam_appid, position',
  tags: 'id', game_tags: 'steam_appid, tag_id',
};
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'");
  const result = {};
  for (const [table, order] of Object.entries(tables)) {
    // Identifiers come only from the fixed table map, never from user input.
    await client.query(`DECLARE fingerprint_cursor NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS payload FROM steam_forum.${table} t ORDER BY ${order}`);
    const hash = createHash('sha256');
    let count = 0;
    while (true) {
      const { rows } = await client.query('FETCH 100 FROM fingerprint_cursor');
      if (rows.length === 0) break;
      for (const row of rows) hash.update(row.payload).update('\n');
      count += rows.length;
    }
    await client.query('CLOSE fingerprint_cursor');
    result[table] = { count, sha256: hash.digest('hex') };
  }
  await client.query('COMMIT');
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally { await client.end(); }
