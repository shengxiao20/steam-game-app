import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { hashPassword, verifyPassword } from '../apps/api/dist/auth/password.js';

if (!process.env.FORUM_TEST_DATABASE_URL) throw new Error('FORUM_TEST_DATABASE_URL is required');
const url = new URL(process.env.FORUM_TEST_DATABASE_URL);
if (url.pathname !== '/steam_forum_test') throw new Error('Tests require a separate database named steam_forum_test');
const client = new pg.Client({ connectionString: url.toString() });
const config = readConfig({ ...process.env, DATABASE_URL: url.toString(), NODE_ENV: 'test' });
let app;
let base;
let ownedSchema = false;
let requestNumber = 0;
const password = 'a-strong-test-password';
const batchId = randomUUID();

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
  await client.connect();
  assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name, 'steam_forum_test');
  const existing = await client.query("SELECT to_regnamespace('steam_forum') AS name");
  assert.equal(existing.rows[0].name, null, 'Refusing to replace an existing test schema');
  await client.query('BEGIN');
  try {
    await client.query(await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
    await client.query(`INSERT INTO steam_forum.import_batches(id,source_file,source_sha256,record_count,quality_report)
      VALUES ($1,'test.csv',$2,3,'{}')`, [batchId, '0'.repeat(64)]);
    await client.query(`INSERT INTO steam_forum.games(steam_appid,name,is_released,release_date,achievement_count,is_free,source_initial_price_usd,metacritic_score,import_batch_id)
      VALUES (730,'Counter-Strike 2',true,'2012-08-21',0,true,0,0,$1),
             (1000,'Literal 100%_game',true,'2020-01-01',2,false,9.99,80,$1),
             (1001,'Unreleased Test',false,NULL,0,false,0,0,$1)`, [batchId]);
    await client.query(`INSERT INTO steam_forum.game_steam_review_stats(steam_appid,total_reviews,positive_reviews,negative_reviews,review_score_code,review_score_description,positive_percentage,import_batch_id)
      VALUES (730,100,90,10,8,'Very Positive',90,$1),(1000,10,8,2,7,'Positive',80,$1),(1001,0,0,0,0,'No Reviews',0,$1)`, [batchId]);
    await client.query("INSERT INTO steam_forum.genres(name) VALUES ('Action'); INSERT INTO steam_forum.platforms(name) VALUES ('windows'); INSERT INTO steam_forum.game_genres VALUES (730,1); INSERT INTO steam_forum.game_platforms VALUES (730,1);");
    await client.query('COMMIT');
    ownedSchema = true;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  const migration = await readFile(new URL('../sql/001_forum.sql', import.meta.url), 'utf8');
  await client.query('BEGIN');
  await assert.rejects(client.query(`${migration}\nSELECT 1 / 0;`), { code: '22012' });
  await client.query('ROLLBACK');
  assert.equal((await client.query("SELECT to_regclass('steam_forum.users') AS name")).rows[0].name, null);
  await client.query('BEGIN');
  try { await client.query(migration); await client.query('COMMIT'); }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api`;
});
after(async () => {
  if (app) await app.close();
  if (ownedSchema) await client.query('DROP SCHEMA steam_forum CASCADE');
  await client.end();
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
  await assert.rejects(client.query(await readFile(new URL('../sql/001_forum.sql', import.meta.url), 'utf8')), { code: '42P07' });
  await client.query('ROLLBACK');
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM steam_forum.games')).rows[0].count, 3);
});

test('game listing supports stable pagination, filters and literal search', async () => {
  const first = await request('/games?limit=1');
  assert.equal(first.status, 200);
  assert.equal(first.data.total, 3);
  assert.equal(first.data.items[0].steamAppid, 730);
  assert.equal((await request('/games?page=2&limit=1')).data.items[0].steamAppid, 1000);
  assert.equal((await request('/games?free=true&genre=1&platform=1')).data.total, 1);
  assert.equal((await request('/games?free=false')).data.total, 2);
  assert.equal((await request('/games?search=100%25_')).data.total, 1);
  assert.equal((await request('/games?search=%25_')).data.total, 1);
  assert.equal((await request('/games?search=%27%20OR%201%3D1--')).data.total, 0);
  assert.equal((await request('/games?sort=name')).data.items[0].name, 'Counter-Strike 2');
  assert.equal((await request('/games?sort=release')).data.items[0].steamAppid, 1000);
});

test('details preserve source prices and zero values; missing games return 404', async () => {
  const game = await request('/games/1001');
  assert.equal(game.status, 200);
  assert.equal(game.data.isFree, false);
  assert.equal(game.data.sourceInitialPriceUsd, '0.00');
  assert.equal(game.data.metacriticScore, 0);
  assert.equal(game.data.releaseDate, null);
  assert.deepEqual(game.data.developers, []);
  assert.equal((await request('/games/730')).data.platforms[0], 'windows');
  assert.equal((await request('/games/filters')).data.genres[0].name, 'Action');
  assert.equal((await request('/games/999999')).status, 404);
  assert.equal((await request('/games/999999/threads')).status, 404);
});

test('validation rejects unknown fields, invalid booleans, IDs and bounds', async () => {
  for (const path of ['/games?page=0', '/games?limit=51', '/games?free=1', '/games?sort=unknown', '/games?search=x', '/games?extra=x', '/games/2147483648', '/threads/not-a-uuid']) {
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
