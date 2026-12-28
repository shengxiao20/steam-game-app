import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../apps/api/dist/app.js';
import { readConfig } from '../apps/api/dist/config.js';
import { RedisService } from '../apps/api/dist/redis/redis.service.js';
import { redisKeyNamespace } from '../apps/api/dist/redis/redis.constants.js';

const url = process.env.LIBRARY_TEST_DATABASE_URL;
if (!url || !['/library_verify', '/steam_forum_test'].includes(new URL(url).pathname)) {
  throw Error('Use a migrated library_verify or steam_forum_test with game data');
}
const config = readConfig({ ...process.env, DATABASE_URL: url, NODE_ENV: 'test' });
const db = new pg.Client({ connectionString: url });
let app, base, alice, bob, id;
const users = [];
async function request(path, cookie, method = 'GET', body, expected = 200) {
  const res = await fetch(base + path, { method, headers: { origin: config.appOrigin,
    ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? null : await res.json();
  assert.equal(res.status, expected, JSON.stringify(data).slice(0, 200));
  if (path === '/auth/register') {
    users.push(data.user.id);
    return res.headers.get('set-cookie').split(';')[0];
  }
  return data;
}
before(async () => {
  await db.connect();
  app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl() + '/api';
  const register = () => request('/auth/register', null, 'POST', {
    username: 'lib_' + randomUUID().slice(0,8), password: randomUUID(),
  }, 201);
  alice = await register();
  bob = await register();
  id = (await db.query('SELECT steam_appid FROM steam_forum.game_genres ORDER BY steam_appid LIMIT 1')).rows[0].steam_appid;
});
after(async () => {
  for (const cookie of [alice,bob].filter(Boolean)) await fetch(base + '/auth/logout', {method:'POST', headers:{cookie, origin:config.appOrigin}});
  await db.query('DELETE FROM steam_forum.users WHERE id=ANY($1::uuid[])', [users]);
  await db.end();
  await app?.close();
});
const game = () => '/library/games/' + id;
const rec = '/library/recommendations';

test('session isolation, cold start, recommendations and versioned cache', async () => {
  await request('/library', null, 'GET', undefined, 401);
  const cold = await request(rec,alice);
  assert.equal(cold.personalized,false);
  assert.ok(cold.items.length);
  const redis = app.get(RedisService);
  const prefix = redisKeyNamespace(url) + ':library:v1:' + users[0] + ':';
  assert.ok(await redis.ttl(prefix + '0') > 0);
  const wish = await request(game(),alice,'PUT',{status:'wishlist',favorite:true,version:'0'});
  assert.equal((await request(game(),bob)).status,null);
  await request(game(),alice,'PATCH',{rating:9,version:wish.version},400);
  const start = performance.now();
  const data = await request(rec,alice);
  const computed = performance.now() - start;
  assert.ok(data.personalized && data.preferences.length && data.items.length);
  assert.ok(data.items.every(item => item.steamAppid !== id && item.score <= 100 && item.reasons.length));
  const cachedStart = performance.now();
  assert.deepEqual(await request(rec,alice),data);
  console.log('Recommendation request ms, cold / cached:', Math.round(computed), Math.round(performance.now()-cachedStart));
  assert.ok(await redis.ttl(prefix + wish.version) > 0);
  const hide = '/library/games/' + data.items[0].steamAppid;
  const ignored = await request(hide,alice,'PUT',{status:'ignored',version:'0'});
  assert.ok((await request(rec,alice)).items.every(item => item.steamAppid !== ignored.steamAppid));
  await request(hide+'?version='+ignored.version,alice,'DELETE');
});

test('atomic save, database checks, stale edits and rating retained on removal', async () => {
  const wish = await request(game(),alice);
  const input = {status:'owned',version:wish.version,progress:'completed',note:'private',rating:9};
  const row = await request(game(),alice,'PUT',input);
  assert.ok(row.completedAt);
  assert.equal(row.rating,9);
  await request(game(),alice,'PATCH',{version:row.version,rating:11},400);
  await request(game(),alice,'PATCH',{version:row.version,userId:users[1]},400);
  await assert.rejects(db.query("UPDATE steam_forum.user_games SET play_status=NULL WHERE user_id=$1",[users[0]]),{code:'23514'});
  const list = await request('/library?sort=rating&progress=completed&limit=1',alice);
  assert.equal(list.stats.completed,1);
  assert.equal(list.items[0].note,'private');
  const detail = await request('/games/'+id,alice);
  const filters = await request('/games/filters',alice);
  const platform = filters.platforms.find(p => detail.platforms.includes(p.name));
  if (platform) assert.equal((await request('/library?platform='+platform.id,alice)).total,1);
  const batch = await request('/library/games?ids='+id,alice);
  assert.equal(batch[0].rating,9);
  assert.equal((await request('/library?tab=favorite&limit=1&page=2',alice)).items.length,0);
  assert.equal((await request('/library',bob)).total,0);
  const results = await Promise.all(['a','b'].map(note=>fetch(base+game(),{method:'PATCH',
    headers:{cookie:alice,origin:config.appOrigin,'content-type':'application/json'},body:JSON.stringify({version:row.version,note})})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const current = await request(game(),alice);
  const invalid = await request(game(),alice,'PATCH',{version:current.version,note:'x'.repeat(1001)},400);
  assert.equal(invalid.statusCode,400);
  const removed = await request(game()+'?version='+current.version,alice,'DELETE');
  assert.equal(removed.status,null);
  assert.equal(removed.rating,9);
  assert.equal((await request('/library?tab=rated',alice)).total,1);
  await request('/library/ratings/'+id+'?version=0',alice,'DELETE');
  assert.equal((await request(game(),alice)).rating,null);
});

test('history deduplicates, isolates users and clears', async () => {
  for (let i=0;i<2;i++) await request('/library/history/'+id,alice,'POST',undefined,201);
  assert.equal((await request('/library?tab=history',alice)).items[0].viewCount,1);
  assert.equal((await request('/library?tab=history',bob)).total,0);
  await request('/library/history',alice,'DELETE');
  assert.equal((await request('/library?tab=history',alice)).total,0);
});

test('existing game search, forum writes and campaign status still work', async () => {
  const games = await request('/games?search=Counter-Strike',alice);
  assert.ok(games.items.some(g=>g.steamAppid===730));
  assert.equal((await request('/seckill',alice)).steamAppid,730);
  const post = await request('/games/730/threads',alice,'POST',{title:'Library test',body:'private test database'},201);
  try {
    const reply = await request('/threads/'+post.id+'/replies',bob,'POST',{body:'test reply'},201);
    assert.equal((await request('/threads/'+post.id,alice)).replyCount,1);
    await request('/replies/'+reply.id,bob,'DELETE',undefined,204);
    await request('/threads/'+post.id,alice,'DELETE',undefined,204);
    await request('/threads/'+post.id,bob,'GET',undefined,404);
  } finally {
    await db.query('DELETE FROM steam_forum.replies WHERE thread_id=$1 AND author_id=$2',[post.id,users[1]]);
    await db.query('DELETE FROM steam_forum.threads WHERE id=$1 AND author_id=$2',[post.id,users[0]]);
  }
});
