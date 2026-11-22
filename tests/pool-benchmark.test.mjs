import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createUnpooledQuery } from '../scripts/bench/unpooled-query.mjs';

test('unpooled queries create and close a separate client for every SQL statement', async () => {
  const calls = [];
  let id = 0;
  const driver = createUnpooledQuery(() => {
    const client = ++id;
    return { async connect() { calls.push([client, 'connect']); },
      async query(sql, values) { calls.push([client, sql, values]); return { rows: [{ client }] }; },
      async end() { calls.push([client, 'end']); } };
  });
  assert.deepEqual(await driver.query('SELECT $1', [1]), [{ client: 1 }]);
  assert.deepEqual(await driver.query('SELECT $1', [2]), [{ client: 2 }]);
  assert.deepEqual(calls, [[1, 'connect'], [1, 'SELECT $1', [1]], [1, 'end'],
    [2, 'connect'], [2, 'SELECT $1', [2]], [2, 'end']]);
  assert.equal(driver.metrics.attempts, 2);
  assert.equal(driver.active.size, 0);
});

test('connection failure is recorded and thrown without retry or pooled fallback', async () => {
  const error = Object.assign(new Error('too many clients'), { code: '53300' });
  let closed = 0;
  const driver = createUnpooledQuery(() => ({ async connect() { throw error; },
    async query() { assert.fail('Must not run SQL after failed connection'); }, async end() { closed++; } }));
  await assert.rejects(driver.query('SELECT 1'), value => value === error);
  assert.equal(closed, 1);
  assert.equal(driver.metrics.attempts, 1);
  assert.equal(driver.metrics.established, 0);
  assert.equal(driver.metrics.errors['53300'], 1);
  assert.equal(driver.active.size, 0);
});

test('SQL failure closes the client and preserves the error', async () => {
  const error = Object.assign(new Error('invalid SQL'), { code: '42601' });
  let closed = false;
  const driver = createUnpooledQuery(() => ({ async connect() {}, async query() { throw error; }, async end() { closed = true; } }));
  await assert.rejects(driver.query('invalid'), value => value === error);
  assert.equal(closed, true);
  assert.equal(driver.metrics.open, 0);
  assert.equal(driver.metrics.errors['42601'], 1);
});

test('unpooled executor supports independent concurrent connections and cleans all clients', async () => {
  const driver = createUnpooledQuery(() => ({ async connect() { await delay(1); },
    async query() { await delay(10); return { rows: [] }; }, async end() {} }));
  await Promise.all(Array.from({ length: 10 }, () => driver.query('SELECT 1')));
  assert.equal(driver.metrics.peakOpen, 10);
  assert.equal(driver.metrics.open, 0);
  assert.equal(driver.active.size, 0);
});
