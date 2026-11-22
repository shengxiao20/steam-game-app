import pg from 'pg';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, realpath, readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

const run = promisify(execFile);
const tables = ['import_batches', 'raw_games', 'games', 'game_steam_review_stats', 'companies',
  'game_companies', 'genres', 'game_genres', 'categories', 'game_categories', 'platforms',
  'game_platforms', 'game_additional_content'];
const copiedSettings = ['shared_buffers', 'work_mem', 'maintenance_work_mem', 'effective_cache_size',
  'max_connections', 'superuser_reserved_connections', 'max_parallel_workers_per_gather',
  'max_parallel_workers', 'max_worker_processes', 'jit', 'jit_above_cost', 'jit_inline_above_cost',
  'jit_optimize_above_cost', 'seq_page_cost', 'random_page_cost', 'cpu_tuple_cost',
  'cpu_index_tuple_cost', 'cpu_operator_cost', 'parallel_setup_cost', 'parallel_tuple_cost',
  'min_parallel_table_scan_size', 'min_parallel_index_scan_size', 'TimeZone'];

export async function createIsolatedPostgres(sourceUrl) {
  const source = new pg.Client({ connectionString: sourceUrl });
  const parameters = source.connectionParameters;
  await source.connect();
  let root, child, exited, log;
  async function cleanup() {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
    if (exited) await exited;
    if (log) { const finished = once(log, 'finish'); log.end(); await finished; }
    if (root) await rm(root, { recursive: true });
  }
  try {
    const [identity] = (await source.query(`SELECT current_user AS username, current_setting('server_version') AS version,
      current_setting('server_encoding') AS encoding, current_setting('lc_collate') AS collate,
      current_setting('lc_ctype') AS ctype, (SELECT system_identifier::text FROM pg_control_system()) AS system_id`)).rows;
    const settings = (await source.query('SELECT name,setting FROM pg_settings WHERE name=ANY($1::text[]) ORDER BY name', [copiedSettings])).rows;
    assert.equal(settings.length, copiedSettings.length);
    const versions = {};
    for (const binary of ['postgres', 'initdb', 'pg_dump', 'psql']) {
      const result = await run(binary, ['--version']);
      versions[binary] = result.stdout.trim();
      assert.ok(result.stdout.includes(identity.version.split(' ')[0]), `${binary} must match the source PostgreSQL version`);
    }
    root = await mkdtemp('/tmp/steam-pool-');
    const data = join(root, 'data'), socket = join(root, 'socket');
    await mkdir(socket, { mode: 0o700 });
    await run('initdb', ['-D', data, '--auth=trust', `--username=${identity.username}`,
      `--encoding=${identity.encoding}`, `--lc-collate=${identity.collate}`, `--lc-ctype=${identity.ctype}`]);
    const args = ['-D', data, '-p', '5432', '-c', 'listen_addresses=', '-c', `unix_socket_directories=${socket}`];
    for (const setting of settings) args.push('-c', `${setting.name}=${setting.setting}`);
    log = createWriteStream(join(root, 'postgres.log'), { flags: 'wx' });
    child = spawn('postgres', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    exited = once(child, 'exit');
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
    await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => finish(new Error('Temporary PostgreSQL startup timed out')), 20000);
      function finish(error) {
        clearTimeout(timer); child.stderr.off('data', received); child.off('exit', stopped); child.off('error', failed);
        if (error) reject(error); else resolve();
      }
      function received(chunk) { output += chunk.toString(); if (output.includes('database system is ready to accept connections')) finish(); }
      function stopped(code) { finish(new Error(`Temporary PostgreSQL exited during startup (${code}): ${output}`)); }
      function failed(error) { finish(error); }
      child.stderr.on('data', received); child.once('exit', stopped); child.once('error', failed);
    });
    const adminUrl = new URL('postgresql://localhost:5432/postgres');
    adminUrl.username = identity.username; adminUrl.searchParams.set('host', socket);
    const admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    try {
      const [actual] = (await admin.query("SELECT current_setting('data_directory') AS directory, system_identifier::text AS system_id FROM pg_control_system()")).rows;
      assert.equal(await realpath(actual.directory), await realpath(data));
      assert.notEqual(actual.system_id, identity.system_id, 'Never benchmark by modifying the source cluster');
      await admin.query('CREATE DATABASE steam_forum_test');
    } finally { await admin.end(); }
    const testUrl = new URL(adminUrl); testUrl.pathname = '/steam_forum_test';
    const destination = new pg.Client({ connectionString: testUrl.toString() });
    await destination.connect();
    try {
      assert.equal((await destination.query('SELECT current_database() AS name')).rows[0].name, 'steam_forum_test');
      await destination.query('BEGIN');
      const schema = await readFile(new URL('../../data/schema.sql', import.meta.url), 'utf8');
      const forum = await readFile(new URL('../../data/001_forum.sql', import.meta.url), 'utf8');
      await destination.query(schema); await destination.query(forum);
      await destination.query('INSERT INTO steam_forum.schema_migrations(version,sha256) VALUES($1,$2)', ['001_forum', createHash('sha256').update(forum).digest('hex')]);
      await destination.query('COMMIT');
    } catch (error) { await destination.query('ROLLBACK'); throw error; }
    finally { await destination.end(); }
    const dump = join(root, 'games.sql');
    await run('pg_dump', ['--no-password', '--data-only', '--no-owner', '--no-privileges',
      '--host', parameters.host, '--port', String(parameters.port), '--username', parameters.user,
      '--dbname', parameters.database, '--file', dump, ...tables.map(table => `--table=steam_forum.${table}`)],
    { env: { ...process.env, PGPASSWORD: parameters.password }, maxBuffer: 1024 * 1024 });
    await run('psql', ['-X', '-w', '--dbname', testUrl.toString(), '--single-transaction', '-v', 'ON_ERROR_STOP=1', '-f', dump], { maxBuffer: 1024 * 1024 });
    const maintenance = new pg.Client({ connectionString: testUrl.toString() });
    await maintenance.connect();
    const counts = {};
    try {
      for (const table of tables) {
        const sourceCount = (await source.query(`SELECT count(*)::integer AS n FROM steam_forum.${table}`)).rows[0].n;
        const copiedCount = (await maintenance.query(`SELECT count(*)::integer AS n FROM steam_forum.${table}`)).rows[0].n;
        assert.equal(copiedCount, sourceCount, table); counts[table] = copiedCount;
        await maintenance.query(`VACUUM ANALYZE steam_forum.${table}`);
      }
      await maintenance.query('CHECKPOINT');
    } finally { await maintenance.end(); }
    // No management connection is kept open during the no-pool test.
    await source.end();
    return { root, connectionString: testUrl.toString(), metadata: { identity, versions, settings, counts,
      isolation: 'new private cluster; private Unix socket only; no copied accounts; source database unchanged' }, cleanup };
  } catch (error) {
    await source.end(); await cleanup(); throw error;
  }
}
