import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import assert from 'node:assert/strict';

const [beforeFile, afterFile, outputFile] = process.argv.slice(2);
if (process.argv.length !== 5 || !outputFile.endsWith('.csv')) {
  throw new Error('Usage: compare-search-benchmarks.mjs <before.json> <after.json> <new-comparison.csv>');
}
const before = JSON.parse(await readFile(beforeFile, 'utf8'));
const after = JSON.parse(await readFile(afterFile, 'utf8'));
assert.equal(before.phase, 'before');
assert.equal(after.phase, 'after');
assert.deepEqual(before.method, after.method, 'Different load-test settings');
assert.deepEqual(before.machine, after.machine, 'Different test machines or Node.js versions');
assert.deepEqual(before.database, after.database, 'Different data volume or database settings');
assert.equal(before.databaseSourceSha256, after.databaseSourceSha256, 'Connection-pool implementation changed');
assert.equal(before.results.length, after.results.length);
const rows = [];
for (const previous of before.results) {
  const matches = after.results.filter(result => result.case === previous.case && result.virtualUsers === previous.virtualUsers);
  assert.equal(matches.length, 1);
  const current = matches[0];
  assert.equal(previous.path, current.path);
  assert.equal(previous.requests, current.requests);
  assert.equal(previous.errors, 0);
  assert.equal(current.errors, 0);
  assert.deepEqual(previous.snapshot, current.snapshot, `${previous.case}: API results changed`);
  assert.ok(previous.http.p95Ms > 0 && current.http.p95Ms > 0);
  rows.push({ case: previous.case, path: previous.path, virtualUsers: previous.virtualUsers, requests: previous.requests,
    beforeP50Ms: previous.http.p50Ms, afterP50Ms: current.http.p50Ms,
    beforeP95Ms: previous.http.p95Ms, afterP95Ms: current.http.p95Ms,
    beforeMaxMs: previous.http.maxMs, afterMaxMs: current.http.maxMs,
    beforeRequestsPerSecond: previous.requestsPerSecond, afterRequestsPerSecond: current.requestsPerSecond,
    p95Speedup: Number((previous.http.p95Ms / current.http.p95Ms).toFixed(3)),
    throughputSpeedup: Number((current.requestsPerSecond / previous.requestsPerSecond).toFixed(3)),
    beforeErrors: previous.errors, afterErrors: current.errors });
}
const columns = Object.keys(rows[0]);
const quote = value => `"${String(value).replace(/"/g, '""')}"`;
const csv = [columns.map(quote).join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))].join('\n') + '\n';
const output = resolve(outputFile);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, csv, { flag: 'wx' });
await writeFile(output.slice(0, -4) + '.json', JSON.stringify({
  beforeMeasuredAt: before.measuredAt, afterMeasuredAt: after.measuredAt,
  beforeCodeRevision: before.codeRevision, afterCodeRevision: after.codeRevision,
  database: before.database, method: before.method,
  notes: ['Warm-cache closed-loop test on one machine, not a production capacity guarantee.',
    'Virtual users are concurrent HTTP clients, not database accounts.',
    'Every compared API snapshot is exactly equal; no erroneous responses are omitted.'],
  rows,
}, null, 2) + '\n', { flag: 'wx' });
console.log(`Saved ${rows.length} matched scenarios to ${output}; all API result snapshots are identical.`);
