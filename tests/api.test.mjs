import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createGameFixture, testDatabaseUrl } from './database-fixture.mjs';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { hashPassword, verifyPassword } from '../apps/api/dist/auth/password.js';

const config = readConfig({ ...process.env, DATABASE_URL: testDatabaseUrl(), NODE_ENV: 'test' });
let fixture;
let client;
let app;
let base;
let requestNumber = 0;
const password = 'a-strong-test-password';

async function request(path, { method = 'GET', body, cookie, origin = config.appOrigin, ip } = {}) {
  requestNumber++;
  const headers = { 'x-forwarded-for': ip ?? `192.0.${Math.floor(requestNumber / 250)}.${requestNumber % 250 + 1}` };
  if (origin !== null) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null,
    cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
}
async function register(username) {
  const result = await request('/auth/register', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result;
}

before(async () => {
  fixture = await createGameFixture();
  client = fixture.client;
  const migration = await readFile(new URL('../data/001_forum.sql', import.meta.url), 'utf8');
  await client.query('BEGIN');
  await assert.rejects(client.query(`${migration}\nSELECT 1 / 0;`), { code: '22012' });
  await client.query('ROLLBACK');
  assert.equal((await client.query("SELECT to_regclass('steam_forum.users') AS name")).rows[0].name, null);
  await client.query('BEGIN');
  try { await client.query(migration); await client.query('COMMIT'); }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  await client.query('BEGIN');
  try {
    await client.query(await readFile(new URL('../data/003_dataset.sql', import.meta.url), 'utf8'));
    await client.query('COMMIT');
    await client.query('BEGIN');
    await assert.rejects(client.query(`${await readFile(new URL('../data/004_source_reviews.sql', import.meta.url), 'utf8')}\nSELECT 1 / 0;`), { code: '22012' });
    await client.query('ROLLBACK');
    await client.query(await readFile(new URL('../data/004_source_reviews.sql', import.meta.url), 'utf8'));
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api`;
});
after(async () => {
  if (app) await app.close();
  if (fixture) await fixture.dispose();
});

test('password hashes use distinct salts; invalid hashes are errors', async () => {
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('wrong-password', first), false);
  await assert.rejects(verifyPassword(password, 'corrupt'), /corrupt/);
});

test('migration re-run fails and rolls back without changing games', async () => {
  await client.query('BEGIN');
  await assert.rejects(client.query(await readFile(new URL('../data/001_forum.sql', import.meta.url), 'utf8')), { code: '42P07' });
  await client.query('ROLLBACK');
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM steam_forum.games')).rows[0].count, 3);
});

test('index migration rolls back on failure, records its hash and rejects repeat application', async () => {
  const migration = await readFile(new URL('../data/002_game_indexes.sql', import.meta.url), 'utf8');
  await client.query('BEGIN');
  await assert.rejects(client.query(`${migration}\nSELECT 1 / 0;`), { code: '22012' });
  await client.query('ROLLBACK');
  assert.equal((await client.query("SELECT to_regclass('steam_forum.games_name_trgm_idx') AS name")).rows[0].name, null);
  assert.equal((await client.query("SELECT count(*)::integer AS n FROM pg_extension WHERE extname='pg_trgm'")).rows[0].n, 0);
  const run = promisify(execFile);
  const args = [fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url)), '002_game_indexes'];
  const options = { env: { ...process.env, DATABASE_URL: testDatabaseUrl() } };
  const applied = await run(process.execPath, args, options);
  assert.match(applied.stdout, /Applied 002_game_indexes/);
  const [record] = (await client.query("SELECT sha256 FROM steam_forum.schema_migrations WHERE version='002_game_indexes'")).rows;
  assert.equal(record.sha256, createHash('sha256').update(migration).digest('hex'));
  const indexes = (await client.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='steam_forum' AND indexname IN ('games_name_trgm_idx','games_name_appid_idx','games_release_appid_idx') ORDER BY indexname")).rows;
  assert.equal(indexes.length, 3);
  assert.match(indexes.find(index => index.indexname === 'games_name_trgm_idx').indexdef, /USING gin/);
  assert.match(indexes.find(index => index.indexname === 'games_release_appid_idx').indexdef, /release_date DESC NULLS LAST, steam_appid/);
  await assert.rejects(run(process.execPath, args, options), error => {
    assert.match(error.stderr, /extension "pg_trgm" already exists/);
    return true;
  });
  assert.equal((await client.query('SELECT count(*)::integer AS n FROM steam_forum.games')).rows[0].n, 3);
});

test('schema cleanup rejects populated storage, rolls back failures and preserves retained data', async () => {
  const migration = await readFile(new URL('../data/005_schema_cleanup.sql', import.meta.url), 'utf8');
  const rejectMigration = async (sql, code) => {
    await client.query('BEGIN');
    try { await assert.rejects(client.query(sql), { code }); }
    finally { await client.query('ROLLBACK'); }
  };
  // The description is part of the API contract; the score code is obsolete.
  assert.equal((await request('/games/730')).data.reviewScoreDescription, 'Very Positive');
  await rejectMigration(migration, '55000');
  assert.deepEqual((await client.query('SELECT count(review_score_code)::int AS codes, count(review_score_description)::int AS labels FROM steam_forum.game_steam_review_stats')).rows[0], { codes: 3, labels: 3 });
  await client.query('UPDATE steam_forum.game_steam_review_stats SET review_score_code=NULL');
  await rejectMigration(migration, '55000');
  assert.equal((await client.query('SELECT count(review_score_description)::int AS labels FROM steam_forum.game_steam_review_stats')).rows[0].labels, 3);
  await client.query('UPDATE steam_forum.game_steam_review_stats SET review_score_description=NULL');
  await client.query("INSERT INTO steam_forum.game_additional_content VALUES (730,1,'Existing content')");
  try {
    await rejectMigration(migration, '55000');
    assert.deepEqual((await client.query('SELECT name FROM steam_forum.game_additional_content')).rows, [{ name: 'Existing content' }]);
  } finally { await client.query('DELETE FROM steam_forum.game_additional_content'); }
  await rejectMigration(`ALTER INDEX steam_forum.games_name_appid_idx RENAME TO temporarily_unavailable;\n${migration}`, '42P01');
  const snapshot = async () => {
    const result = {};
    const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='steam_forum' AND tablename<>'game_additional_content' ORDER BY tablename")).rows;
    for (const { tablename } of tables) {
      const row = tablename === 'game_steam_review_stats' ? "to_jsonb(t)-'review_score_code'" : 'to_jsonb(t)';
      const where = tablename === 'schema_migrations' ? " WHERE version NOT IN ('005_schema_cleanup','006_restore_review_score_description')" : '';
      result[tablename] = (await client.query(`SELECT ${row} AS row FROM steam_forum.${tablename} t${where} ORDER BY 1`)).rows;
    }
    return result;
  };
  const original = await snapshot();
  const detail = (await request('/games/730')).data;
  await rejectMigration(`${migration}\nSELECT 1 / 0;`, '22012');
  assert.equal((await client.query('SELECT count(*)::int AS n FROM steam_forum.game_additional_content')).rows[0].n, 0);
  assert.deepEqual((await client.query('SELECT count(review_score_code)::int AS codes, count(review_score_description)::int AS labels FROM steam_forum.game_steam_review_stats')).rows[0], { codes: 0, labels: 0 });
  assert.deepEqual(await snapshot(), original);
  const run = promisify(execFile);
  const options = { env: { ...process.env, DATABASE_URL: testDatabaseUrl() } };
  const cleanupArgs = [fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url)), '005_schema_cleanup'];
  await run(process.execPath, cleanupArgs, options);
  assert.equal((await client.query("SELECT to_regclass('steam_forum.game_additional_content') AS name")).rows[0].name, null);
  await assert.rejects(client.query('SELECT review_score_code FROM steam_forum.game_steam_review_stats'), { code: '42703' });
  const restoreSql = await readFile(new URL('../data/006_restore_review_score_description.sql', import.meta.url), 'utf8');
  const restoreArgs = [fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url)), '006_restore_review_score_description'];
  const restoredMigration = await run(process.execPath, restoreArgs, options);
  assert.match(restoredMigration.stdout, /Applied 006_restore_review_score_description/);
  assert.equal((await client.query('SELECT count(review_score_description)::int AS labels FROM steam_forum.game_steam_review_stats')).rows[0].labels, 0);
  const [restoreRecord] = (await client.query("SELECT sha256 FROM steam_forum.schema_migrations WHERE version='006_restore_review_score_description'")).rows;
  assert.equal(restoreRecord.sha256, createHash('sha256').update(restoreSql).digest('hex'));
  assert.deepEqual(await snapshot(), original);
  assert.deepEqual((await request('/games/730')).data, detail);
  await assert.rejects(run(process.execPath, cleanupArgs, options));
  await assert.rejects(run(process.execPath, restoreArgs, options));
  assert.deepEqual(await snapshot(), original);
});

test('game listing supports stable pagination, filters and literal search', async () => {
  const first = await request('/games?limit=1');
  assert.equal(first.status, 200);
  assert.equal(first.data.total, 3);
  assert.equal(first.data.items[0].steamAppid, 730);
  assert.equal((await request('/games?page=2&limit=1')).data.items[0].steamAppid, 1000);
  assert.equal((await request('/games?free=true&genre=1&platform=1')).data.total, 1);
  assert.equal((await request('/games?free=false')).data.total, 2);
  assert.equal((await request('/games?search=l')).data.total, 2);
  assert.equal((await request('/games?search=100%25_')).data.total, 1);
  assert.equal((await request('/games?search=%25_')).data.total, 1);
  assert.equal((await request('/games?search=%27%20OR%201%3D1--')).data.total, 0);
  assert.deepEqual((await request('/games?sort=positive')).data.items.map(game => game.steamAppid), [730, 1000, 1001]);
  assert.equal((await request('/games?sort=release')).data.items[0].steamAppid, 1000);
});

test('genre filters require every selected type and preserve pagination', async () => {
  const adventure = await request('/games?genre=2&limit=1&page=2');
  assert.equal(adventure.status, 200);
  assert.equal(adventure.data.total, 2);
  assert.deepEqual(adventure.data.items.map(game => game.steamAppid), [1000]);
  const combined = await request('/games?genre=1&genre=2&free=true&platform=1&limit=1');
  assert.equal(combined.status, 200);
  assert.equal(combined.data.total, 1);
  assert.deepEqual(combined.data.items.map(game => game.steamAppid), [730]);
  const next = await request('/games?genre=1&genre=2&limit=1&page=2');
  assert.equal(next.data.total, 1);
  assert.deepEqual(next.data.items, []);
  const disjoint = await request('/games?genre=1&genre=3');
  assert.equal(disjoint.status, 200);
  assert.equal(disjoint.data.total, 0);
  assert.deepEqual(disjoint.data.items, []);
  const repeated = await request('/games?genre=2&genre=1&genre=2');
  assert.equal(repeated.status, 200);
  assert.equal(repeated.data.total, 1);
  assert.deepEqual(repeated.data.items.map(game => game.steamAppid), [730]);
  assert.equal((await request('/games?genre=1&genre=999999')).data.total, 0);
});

test('genre filters group translated aliases and match any source ID in the group', async () => {
  const [alias] = (await client.query("SELECT id::integer FROM steam_forum.genres WHERE name='Stratégie'")).rows;
  await client.query('INSERT INTO steam_forum.game_genres(steam_appid,genre_id) VALUES (1000,$1)', [alias.id]);
  try {
    const filters = (await request('/games/filters')).data;
    const strategy = filters.genres.filter(genre => genre.name === '策略');
    assert.deepEqual(strategy, [{ id: 3, name: '策略', ids: [3, 6, 7] }]);
    const selected = await request(`/games?genre=${alias.id}`);
    assert.equal(selected.status, 200);
    assert.deepEqual(selected.data.items.map(game => game.steamAppid), [1000, 1001]);
    const combined = await request('/games?genre=3&genre=2');
    assert.deepEqual(combined.data.items.map(game => game.steamAppid), [1000]);
  } finally {
    await client.query('DELETE FROM steam_forum.game_genres WHERE steam_appid=1000 AND genre_id=$1', [alias.id]);
  }
});

test('genre validation rejects invalid single values and array members', async () => {
  for (const value of ['', '0', '-1', '1.5', '2147483648', 'invalid', '1,2']) {
    for (const query of [`genre=${value}`, `genre=1&genre=${value}`]) {
      assert.equal((await request(`/games?${query}`)).status, 400, query);
    }
  }
});

test('ID-first pagination preserves ties, null dates and exclusion of games without review rows', async () => {
  const ids = [1002, 1003, 1004];
  const [savedRate] = (await client.query('SELECT positive_percentage FROM steam_forum.game_steam_review_stats WHERE steam_appid=1001')).rows;
  try {
    for (const id of ids) await client.query(`INSERT INTO steam_forum.games
      (steam_appid,name,is_released,release_date,achievement_count,is_free,source_price,metacritic_score,import_batch_id)
      SELECT $1,name,is_released,release_date,achievement_count,is_free,source_price,metacritic_score,import_batch_id
      FROM steam_forum.games WHERE steam_appid=730`, [id]);
    for (const id of ids.slice(0, 2)) await client.query(`INSERT INTO steam_forum.game_steam_review_stats
      (steam_appid,total_reviews,positive_reviews,negative_reviews,positive_percentage,import_batch_id)
      SELECT $1,total_reviews,positive_reviews,negative_reviews,positive_percentage,import_batch_id
      FROM steam_forum.game_steam_review_stats WHERE steam_appid=730`, [id]);
    await client.query('UPDATE steam_forum.game_steam_review_stats SET positive_percentage=NULL WHERE steam_appid=1001');
    for (const sort of ['reviews', 'positive']) {
      const page = await request(`/games?limit=2&page=2&sort=${sort}`);
      assert.equal(page.data.total, 5);
      assert.deepEqual(page.data.items.map(game => game.steamAppid), [1003, 1000]);
    }
    const rated = await request('/games?limit=5&sort=positive');
    assert.deepEqual(rated.data.items.map(game => game.steamAppid), [730, 1002, 1003, 1000, 1001]);
    assert.equal(rated.data.items.at(-1).positivePercentage, null);
    const released = await request('/games?limit=2&page=2&sort=release');
    assert.deepEqual(released.data.items.map(game => game.steamAppid), [1002, 1003]);
    const last = await request('/games?limit=1&page=5&sort=release');
    assert.equal(last.data.items[0].steamAppid, 1001);
    assert.equal(last.data.items[0].releaseDate, null);
    const missingReview = await request('/games/1004');
    assert.equal(missingReview.status, 404);
  } finally {
    await client.query('DELETE FROM steam_forum.game_steam_review_stats WHERE steam_appid=ANY($1::integer[])', [ids]);
    await client.query('DELETE FROM steam_forum.games WHERE steam_appid=ANY($1::integer[])', [ids]);
    await client.query('UPDATE steam_forum.game_steam_review_stats SET positive_percentage=$1 WHERE steam_appid=1001', [savedRate.positive_percentage]);
  }
});

test('details preserve source prices and zero values; missing games return 404', async () => {
  const game = await request('/games/1001');
  assert.equal(game.status, 200);
  assert.equal(game.data.isFree, false);
  assert.equal(game.data.sourcePrice, '0.00');
  assert.equal(game.data.metacriticScore, 0);
  assert.equal(game.data.releaseDate, null);
  assert.deepEqual(game.data.developers, []);
  assert.equal((await request('/games/730')).data.platforms[0], 'windows');
  assert.equal((await request('/games/filters')).data.genres.find(genre => genre.id === 1).name, '动作');
  assert.equal((await request('/games/999999')).status, 404);
  assert.equal((await request('/games/999999/threads')).status, 404);
});

test('validation rejects unknown fields, invalid booleans, IDs and bounds', async () => {
  for (const path of ['/games?page=0', '/games?limit=51', '/games?free=1', '/games?sort=unknown', '/games?sort=name', '/games?search=', '/games?extra=x', '/games/2147483648', '/threads/not-a-uuid']) {
    assert.equal((await request(path)).status, 400, path);
  }
  assert.equal((await request('/auth/register', { method: 'POST', body: { username: 'valid_name', password: 'short' } })).status, 400);
  assert.equal((await request('/auth/register', { method: 'POST', body: { username: 'valid_name', password, role: 'admin' } })).status, 400);
});

test('session cookies are HttpOnly; registration, case-insensitive login and logout work', async () => {
  assert.equal((await request('/auth/session')).data.user, null);
  const account = await register('Account_One');
  assert.equal(account.data.user.username, 'account_one');
  assert.equal(account.data.user.role, 'user');
  const setCookie = account.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.doesNotMatch(setCookie, /Secure;/);
  assert.equal(account.headers.get('cache-control'), 'no-store');
  const token = account.cookie.split('=')[1];
  const stored = (await client.query('SELECT token_hash FROM steam_forum.sessions WHERE user_id=$1', [account.data.user.id])).rows[0].token_hash;
  assert.notEqual(stored, token);
  assert.equal(stored, createHash('sha256').update(token).digest('hex'));
  assert.equal((await request('/auth/session', { cookie: account.cookie })).data.user.id, account.data.user.id);
  assert.equal((await request('/auth/register', { method: 'POST', body: { username: 'ACCOUNT_ONE', password } })).status, 409);
  assert.equal((await request('/auth/login', { method: 'POST', body: { username: 'account_one', password: 'wrong-password-long' } })).status, 401);
  assert.equal((await request('/auth/login', { method: 'POST', body: { username: 'missing_user', password } })).status, 401);
  const login = await request('/auth/login', { method: 'POST', body: { username: 'ACCOUNT_ONE', password }, cookie: account.cookie });
  assert.equal(login.status, 200);
  assert.equal((await request('/auth/session', { cookie: account.cookie })).data.user, null, 'Old session must be revoked');
  assert.equal((await request('/auth/logout', { method: 'POST', cookie: login.cookie })).status, 204);
  assert.equal((await request('/auth/session', { cookie: login.cookie })).data.user, null);
});

test('expired, revoked and malformed sessions cannot write', async () => {
  const account = await register('expiry_user');
  await client.query("UPDATE steam_forum.sessions SET created_at=now()-interval '2 days', expires_at=now()-interval '1 day' WHERE user_id=$1", [account.data.user.id]);
  assert.equal((await request('/auth/session', { cookie: account.cookie })).data.user, null);
  assert.equal((await request('/games/730/threads', { method: 'POST', cookie: account.cookie, body: { title: 'Title', body: 'Body' } })).status, 401);
  assert.equal((await request('/auth/session', { cookie: 'steam_forum_session=bad' })).status, 401);
});

test('write endpoints require a trusted Origin and authenticated user', async () => {
  assert.equal((await request('/auth/login', { method: 'POST', body: { username: 'account_one', password }, origin: null })).status, 403);
  assert.equal((await request('/auth/register', { method: 'POST', body: { username: 'csrf_user', password }, origin: 'http://evil.example' })).status, 403);
  assert.equal((await request('/games/730/threads', { method: 'POST', body: { title: 'Title', body: 'Body' } })).status, 401);
});

test('forum supports posts, ordered replies, owner edits and logical deletion', async () => {
  const owner = await register('forum_owner');
  const other = await register('forum_other');
  const created = await request('/games/730/threads', { method: 'POST', cookie: owner.cookie, body: { title: '  First topic  ', body: '<script>alert(1)</script>\nPlain text' } });
  assert.equal(created.status, 201);
  const id = created.data.id;
  assert.equal(created.data.title, 'First topic');
  assert.match(created.data.body, /<script>/);
  assert.equal((await request('/games/730/threads?limit=1')).data.total, 1);
  assert.equal((await request(`/threads/${id}`, { method: 'PATCH', cookie: other.cookie, body: { title: 'No', body: 'No' } })).status, 403);
  assert.equal((await request(`/threads/${id}/hide`, { method: 'POST', cookie: other.cookie })).status, 403);
  assert.equal((await request(`/threads/${id}`, { method: 'PATCH', cookie: owner.cookie, body: { title: 'Changed', body: 'Updated body' } })).status, 200);
  assert.equal((await request(`/threads/${id}/replies`, { method: 'POST', cookie: other.cookie, body: { body: '  ' } })).status, 400);
  const reply = await request(`/threads/${id}/replies`, { method: 'POST', cookie: other.cookie, body: { body: 'First reply' } });
  assert.equal(reply.status, 201);
  const second = await request(`/threads/${id}/replies`, { method: 'POST', cookie: owner.cookie, body: { body: 'Second reply' } });
  assert.equal(second.status, 201);
  assert.equal((await request(`/threads/${id}/replies?limit=1&page=2`)).data.items[0].id, second.data.id);
  assert.equal((await request(`/threads/${id}`)).data.replyCount, 2);
  assert.equal((await request(`/replies/${reply.data.id}`, { method: 'PATCH', cookie: owner.cookie, body: { body: 'No' } })).status, 403);
  assert.equal((await request(`/replies/${reply.data.id}`, { method: 'PATCH', cookie: other.cookie, body: { body: 'Edited reply' } })).data.body, 'Edited reply');
  assert.equal((await request(`/replies/${reply.data.id}`, { method: 'DELETE', cookie: other.cookie })).status, 204);
  assert.equal((await request(`/threads/${id}`)).data.replyCount, 1);
  assert.equal((await client.query('SELECT deleted_at FROM steam_forum.replies WHERE id=$1', [reply.data.id])).rows[0].deleted_at instanceof Date, true);
  assert.equal((await request(`/threads/${id}`, { method: 'DELETE', cookie: owner.cookie })).status, 204);
  assert.equal((await request(`/threads/${id}`)).status, 404);
  assert.equal((await request(`/threads/${id}/replies`)).status, 404);
  assert.equal((await request(`/threads/${id}/replies`, { method: 'POST', cookie: other.cookie, body: { body: 'No' } })).status, 404);
  assert.equal((await request(`/replies/${second.data.id}`, { method: 'PATCH', cookie: owner.cookie, body: { body: 'No' } })).status, 404);
  assert.equal((await client.query('SELECT deleted_at FROM steam_forum.threads WHERE id=$1', [id])).rows[0].deleted_at instanceof Date, true);
});

test('administrators can hide content; hidden parents block all public reply access', async () => {
  const author = await register('mod_author');
  const admin = await register('mod_admin');
  await client.query("UPDATE steam_forum.users SET role='admin' WHERE id=$1", [admin.data.user.id]);
  const thread = await request('/games/730/threads', { method: 'POST', cookie: author.cookie, body: { title: 'Moderated', body: 'Body' } });
  const reply = await request(`/threads/${thread.data.id}/replies`, { method: 'POST', cookie: author.cookie, body: { body: 'Reply' } });
  assert.equal((await request(`/replies/${reply.data.id}/hide`, { method: 'POST', cookie: admin.cookie })).status, 204);
  assert.equal((await request(`/threads/${thread.data.id}/replies`)).data.total, 0);
  assert.equal((await request(`/threads/${thread.data.id}/hide`, { method: 'POST', cookie: admin.cookie })).status, 204);
  assert.equal((await request(`/threads/${thread.data.id}`)).status, 404);
  assert.equal((await request(`/threads/${thread.data.id}/replies`)).status, 404);
  assert.equal((await client.query('SELECT hidden_at FROM steam_forum.threads WHERE id=$1', [thread.data.id])).rows[0].hidden_at instanceof Date, true);
});

test('registration and session rotation roll back together when session storage fails', async () => {
  const previous = await register('tx_existing');
  await client.query(`CREATE FUNCTION steam_forum.reject_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'intentional test failure'; END $$;
    CREATE TRIGGER reject_session BEFORE INSERT ON steam_forum.sessions FOR EACH ROW EXECUTE FUNCTION steam_forum.reject_session();`);
  try {
    assert.equal((await request('/auth/register', { method: 'POST', cookie: previous.cookie, body: { username: 'tx_new_user', password } })).status, 500);
    assert.equal((await client.query("SELECT count(*)::integer AS count FROM steam_forum.users WHERE username='tx_new_user'")).rows[0].count, 0);
    assert.equal((await request('/auth/session', { cookie: previous.cookie })).data.user.id, previous.data.user.id);
  } finally {
    await client.query('DROP TRIGGER reject_session ON steam_forum.sessions; DROP FUNCTION steam_forum.reject_session();');
  }
  assert.equal((await request('/auth/register', { method: 'POST', cookie: 'steam_forum_session=bad', body: { username: 'bad_cookie_user', password } })).status, 401);
  assert.equal((await client.query("SELECT count(*)::integer AS count FROM steam_forum.users WHERE username='bad_cookie_user'")).rows[0].count, 0);
});

test('login is limited to ten attempts per minute per client IP', async () => {
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await request('/auth/login', { method: 'POST', ip: '198.51.100.25', body: { username: 'missing_limit_user', password } })).status, 401);
  }
  assert.equal((await request('/auth/login', { method: 'POST', ip: '198.51.100.25', body: { username: 'missing_limit_user', password } })).status, 429);
});

test('configuration rejects missing values and insecure production settings', () => {
  assert.throws(() => readConfig({}), /required/);
  assert.throws(() => readConfig({ ...process.env, NODE_ENV: 'production' }), /HTTPS/);
  assert.throws(() => readConfig({ ...process.env, API_HOST: '0.0.0.0' }), /127/);
  assert.throws(() => readConfig({ ...process.env, COOKIE_SECURE: 'maybe' }), /true or false/);
  assert.equal(readConfig({ ...process.env, NODE_ENV: 'production', APP_ORIGIN: 'https://forum.example', COOKIE_SECURE: 'true' }).cookieSecure, true);
});

test('replacement migrates legacy data and removes only obsolete current fields', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-schema-upgrade-test-'));
  const databaseName = 'steam_forum_migrate_test';
  const run = promisify(execFile);
  const database = new URL(testDatabaseUrl());
  const env = { ...process.env, PGHOST: database.hostname, PGPORT: database.port,
    PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) };
  const targetUrl = new URL(testDatabaseUrl());
  targetUrl.pathname = `/${databaseName}`;
  const target = new pg.Client({ connectionString: targetUrl.toString() });
  let created = false;
  try {
    await client.query(`CREATE DATABASE ${databaseName}`);
    created = true;
    await target.connect();
    await target.query('BEGIN');
    try {
      await target.query(await readFile(new URL('../data/schema.sql', import.meta.url), 'utf8'));
      await target.query(await readFile(new URL('./fixtures/games.sql', import.meta.url), 'utf8'));
      await target.query(await readFile(new URL('../data/001_forum.sql', import.meta.url), 'utf8'));
      await target.query(await readFile(new URL('../data/002_game_indexes.sql', import.meta.url), 'utf8'));
      await target.query(`INSERT INTO steam_forum.raw_games
        (import_batch_id,record_number,steam_appid,name,developers,publishers,categories,genres,required_age,n_achievements,platforms,is_released,release_date,additional_content,total_reviews,total_positive,total_negative,review_score,review_score_desc,positive_percentual,metacritic,is_free,"price_initial (USD)")
        VALUES ('00000000-0000-4000-8000-000000000001',1,'730','Counter-Strike 2','[]','[]','[]','[]','0','0','windows','True','2012-08-21','Legacy DLC','100','90','10','8','Very Positive','90','0','True','0')`);
      await target.query("INSERT INTO steam_forum.game_additional_content VALUES (730,1,'Legacy DLC')");
      await target.query('COMMIT');
    } catch (error) { await target.query('ROLLBACK'); throw error; }
    const source = join(directory, 'replacement.csv');
    await run('python3', ['-c', `import sys; from pathlib import Path; sys.path.insert(0, 'tests'); from test_replacement import _row, _write; _write(Path(sys.argv[1]), _row(app_id='1000'))`, source]);
    const backup = join(directory, 'pre-cleanup.dump');
    await run('python3', ['-m', 'scripts.replace_games', '--database', databaseName,
      '--csv', source, '--backup', backup, '--migrate'], { env });
    const migrations = (await target.query("SELECT version,sha256 FROM steam_forum.schema_migrations WHERE version IN ('003_dataset','005_schema_cleanup','006_restore_review_score_description') ORDER BY version")).rows;
    for (const version of ['003_dataset','005_schema_cleanup','006_restore_review_score_description']) {
      const sql = await readFile(new URL(`../data/${version}.sql`, import.meta.url), 'utf8');
      assert.equal(migrations.find(row => row.version === version).sha256, createHash('sha256').update(sql).digest('hex'));
    }
    assert.equal((await target.query("SELECT to_regclass('steam_forum.game_additional_content') AS name")).rows[0].name, null);
    assert.deepEqual((await target.query("SELECT to_regclass('steam_forum.game_steam_review_stats') IS NOT NULL AS present, count(*)::int AS games FROM steam_forum.game_steam_review_stats")).rows[0], { present: true, games: 1 });
    assert.deepEqual((await target.query('SELECT steam_appid,total_reviews,positive_reviews,negative_reviews,positive_percentage FROM steam_forum.game_steam_review_stats')).rows[0], {
      steam_appid: 1000, total_reviews: 3, positive_reviews: 2, negative_reviews: 1, positive_percentage: '66.67',
    });
    assert.equal((await target.query("SELECT source_data->>'additional_content' AS preserved FROM steam_forum.raw_games WHERE source_data->>'steam_appid'='730'")).rows[0].preserved, 'Legacy DLC');
    await assert.rejects(target.query('SELECT review_score_code FROM steam_forum.game_steam_review_stats'), { code: '42703' });
    assert.equal((await target.query('SELECT review_score_description FROM steam_forum.game_steam_review_stats')).rows[0].review_score_description, null);
  } finally {
    if (target._connected) await target.end();
    if (created) await client.query(`DROP DATABASE ${databaseName}`);
    await rm(directory, { recursive: true, force: true });
  }
});

test('replacement protects forum references, rolls back failures, preserves accounts and serves missing values', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-replacement-test-'));
  const run = promisify(execFile);
  const database = new URL(testDatabaseUrl());
  const env = { ...process.env, PGHOST: database.hostname, PGPORT: database.port,
    PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) };
  const snapshot = async (db = client) => {
    const result = {};
    for (const table of ['users', 'sessions', 'threads', 'replies']) {
      result[table] = (await db.query(`SELECT to_jsonb(t) AS row FROM steam_forum.${table} t ORDER BY to_jsonb(t)::text`)).rows;
    }
    return result;
  };
  const original = await snapshot();
  const source = join(directory, 'new.csv');
  const replace = backup => run('python3', ['-m', 'scripts.replace_games', '--database', 'steam_forum_test',
    '--csv', source, '--backup', join(directory, backup)], { env });
  try {
    await run('python3', ['-c', `import sys; from pathlib import Path; sys.path.insert(0, 'tests'); from test_replacement import _row, _write; _write(Path(sys.argv[1]), _row(app_id='1000'))`, source]);
    await assert.rejects(replace('references.dump'));
    assert.equal((await request('/games')).data.total, 3);
    assert.deepEqual(await snapshot(), original);
    await run('python3', ['-c', `import sys; from pathlib import Path; sys.path.insert(0, 'tests'); from test_replacement import _row, _write; _write(Path(sys.argv[1]), _row(), _row(app_id='1000', name='', release_date='', price='', price_status='unavailable', achievements='', metacritic_score='', positive='0', negative='0', genres='["Adventure"]', tags='["FPS"]'))`, source]);
    await client.query("CREATE FUNCTION steam_forum.reject_replacement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'intentional replacement failure'; END $$; CREATE TRIGGER reject_replacement BEFORE INSERT ON steam_forum.game_tags FOR EACH ROW EXECUTE FUNCTION steam_forum.reject_replacement();");
    try { await assert.rejects(replace('rollback.dump')); }
    finally { await client.query('DROP TRIGGER reject_replacement ON steam_forum.game_tags; DROP FUNCTION steam_forum.reject_replacement();'); }
    assert.equal((await request('/games')).data.total, 3);
    assert.equal((await request('/games/730')).data.name, 'Counter-Strike 2');
    assert.deepEqual(await snapshot(), original);
    await replace('success.dump');
    await client.query('CREATE DATABASE steam_forum_test_restore');
    const restoreUrl = new URL(testDatabaseUrl());
    restoreUrl.pathname = '/steam_forum_test_restore';
    const restored = new pg.Client({ connectionString: restoreUrl.toString() });
    try {
      await restored.connect();
      await run('pg_restore', ['--exit-on-error', '--single-transaction', '--dbname', 'steam_forum_test_restore', join(directory, 'success.dump')], { env });
      assert.deepEqual(await snapshot(restored), original);
      assert.equal((await restored.query('SELECT count(*)::int AS count FROM steam_forum.games')).rows[0].count, 3);
      assert.deepEqual((await restored.query("SELECT steam_appid FROM steam_forum.games WHERE name ILIKE 'Counter%' ORDER BY steam_appid")).rows, [{ steam_appid: 730 }]);
    } finally {
      await restored.end();
      await client.query('DROP DATABASE steam_forum_test_restore');
    }
    assert.deepEqual(await snapshot(), original);
    assert.equal((await request('/games')).data.total, 2);
    assert.equal((await request('/games/1001')).status, 404);
    const missing = await request('/games/1000');
    assert.equal(missing.status, 200);
    for (const field of ['name', 'releaseDate', 'isReleased', 'isFree', 'sourcePrice',
      'sourcePriceCurrency', 'achievementCount', 'metacriticScore', 'positivePercentage']) assert.equal(missing.data[field], null, field);
    assert.equal(missing.data.dlcCount, 2);
    assert.deepEqual(missing.data.tags, [{ name: 'FPS', votes: null }]);
    assert.deepEqual((await request('/games/730')).data.tags, [{ name: 'Action', votes: 3 }, { name: 'FPS', votes: 12 }]);
    assert.equal((await request('/games?free=true')).data.total, 1);
    assert.equal((await request('/games?free=false')).data.total, 0);
    const action = (await request('/games/filters')).data.genres.find(genre => genre.name === '动作').id;
    const adventure = (await request('/games/filters')).data.genres.find(genre => genre.name === '冒险').id;
    assert.equal((await request(`/games?genre=${action}&genre=${adventure}`)).data.total, 1);
    const raw = (await client.query("SELECT source_data FROM steam_forum.raw_games WHERE source_data->>'app_id'='1000' ORDER BY record_number DESC LIMIT 1")).rows[0].source_data;
    assert.equal(raw.name, '');
    assert.equal(raw.tags, '["FPS"]');
    assert.equal(raw.price, '');
    await assert.rejects(replace('success.dump'));
    assert.equal((await request('/games')).data.total, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('source review imports preserve existing data, reject orphan games, roll back changes and serve plain text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-reviews-test-'));
  const run = promisify(execFile);
  const database = new URL(testDatabaseUrl());
  const env = { ...process.env, PGHOST: database.hostname, PGPORT: database.port,
    PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) };
  const source = join(directory, 'reviews.csv');
  const load = backup => run('python3', ['-m', 'scripts.import_reviews', '--database', 'steam_forum_test',
    '--csv', source, '--backup', join(directory, backup)], { env });
  const write = rows => writeFile(source, [['app_id', 'name', 'reviews'], ...rows]
    .map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n');
  const snapshot = async () => {
    const result = {};
    for (const table of ['games', 'game_steam_review_stats', 'users', 'sessions', 'threads', 'replies', 'import_batches', 'game_source_reviews']) {
      result[table] = (await client.query(`SELECT to_jsonb(t) AS row FROM steam_forum.${table} t ORDER BY to_jsonb(t)::text`)).rows;
    }
    return result;
  };
  const original = await snapshot();
  assert.equal((await request('/games/730')).data.sourceReview, null);
  const html = 'First<br>Second &amp; &lt;img src=x onerror=window.__sourceXss=true&gt;<script>window.__sourceXss=true</script>';
  try {
    await write([['9999999', 'Missing game', 'Text']]);
    await assert.rejects(load('orphan.dump'));
    assert.deepEqual(await snapshot(), original);
    await write([['730', 'Counter-Strike 2', html], ['1000', '', '[]']]);
    await client.query(`CREATE FUNCTION steam_forum.change_game_during_review_import() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE steam_forum.games SET achievement_count=coalesce(achievement_count,0)+1 WHERE steam_appid=NEW.steam_appid;
      RETURN NEW; END $$;
      CREATE TRIGGER change_game_during_review_import AFTER INSERT ON steam_forum.game_source_reviews FOR EACH ROW EXECUTE FUNCTION steam_forum.change_game_during_review_import();`);
    try { await assert.rejects(load('rollback.dump')); }
    finally { await client.query('DROP TRIGGER change_game_during_review_import ON steam_forum.game_source_reviews; DROP FUNCTION steam_forum.change_game_during_review_import();'); }
    assert.deepEqual(await snapshot(), original);
    await load('success.dump');
    const actual = await snapshot();
    for (const table of ['games', 'game_steam_review_stats', 'users', 'sessions', 'threads', 'replies']) {
      assert.deepEqual(actual[table], original[table], table);
    }
    assert.equal(actual.import_batches.length, original.import_batches.length + 1);
    assert.equal(actual.game_source_reviews.length, 2);
    const populated = await request('/games/730');
    assert.equal(populated.status, 200);
    assert.deepEqual(populated.data.sourceReview, { text: 'First\nSecond & <img src=x onerror=window.__sourceXss=true>', sourceFile: 'reviews.csv' });
    assert.deepEqual((await request('/games/1000')).data.sourceReview, { text: null, sourceFile: 'reviews.csv' });
    const raw = (await client.query('SELECT source_data FROM steam_forum.game_source_reviews WHERE steam_appid=730')).rows[0].source_data;
    assert.deepEqual(raw, { app_id: '730', name: 'Counter-Strike 2', reviews: html });
    await assert.rejects(load('duplicate.dump'));
    assert.deepEqual(await snapshot(), actual);
    await write([['730', 'Counter-Strike 2', 'Updated excerpt']]);
    await load('next-batch.dump');
    assert.deepEqual((await request('/games/730')).data.sourceReview, { text: 'Updated excerpt', sourceFile: 'reviews.csv' });
    assert.deepEqual((await request('/games/1000')).data.sourceReview, { text: null, sourceFile: 'reviews.csv' });
    assert.equal((await client.query('SELECT count(*)::integer AS count FROM steam_forum.game_source_reviews')).rows[0].count, 3);
    assert.equal((await client.query("SELECT count(*)::integer AS count FROM steam_forum.game_source_reviews WHERE source_data->>'reviews'=$1", [html])).rows[0].count, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
