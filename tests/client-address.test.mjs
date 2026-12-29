import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createApp, defineEventHandler, getRequestIP, setResponseStatus, toNodeListener } from 'h3';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const { attachClientAddress } = await jiti.import('../apps/web/modules/client-address.ts');
const { clientAddress, CLIENT_ADDRESS_HEADER } = await jiti.import('../apps/web/shared/utils/client-address.ts');

function get(options) {
  return new Promise((resolve, reject) => {
    const req = request({ ...options, method: 'GET', path: '/' }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('development proxy preserves socket IP for queued requests and replaces forged headers', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-client-ip-'));
  const socketPath = process.platform === 'win32'
    ? '\\\\.\\pipe\\steam-client-ip-' + process.pid
    : join(directory, 'worker.sock');
  const servers = [];
  let releaseReady;
  const ready = new Promise(resolve => { releaseReady = resolve; });
  t.after(async () => {
    releaseReady();
    for (const server of servers) {
      server.closeAllConnections();
      await promisify(server.close.bind(server))();
    }
    await rm(directory, { recursive: true });
  });

  const worker = createServer(toNodeListener(createApp().use(defineEventHandler(event => ({
    clientIP: clientAddress(event, true),
    transportIP: getRequestIP(event, { xForwardedFor: false }) ?? null,
  })))));
  worker.listen(socketPath);
  await once(worker, 'listening');
  servers.push(worker);

  const proxy = toNodeListener(createApp()
    .use(defineEventHandler(attachClientAddress))
    .use(defineEventHandler(async (event) => {
      const response = await get({ socketPath, headers: event.node.req.headers });
      setResponseStatus(event, response.status);
      return response.body;
    })));
  let received;
  const incoming = new Promise(resolve => { received = resolve; });
  const front = createServer(async (req, res) => {
    received();
    // Nuxt accepts the request before its dev handler is ready.
    await ready;
    proxy(req, res);
  });
  front.listen(0, '127.0.0.1');
  await once(front, 'listening');
  servers.push(front);
  const address = { hostname: '127.0.0.1', port: front.address().port };

  const queued = get(address);
  await incoming;
  releaseReady();
  const queuedResponse = await queued;
  assert.equal(queuedResponse.status, 200);
  assert.deepEqual(queuedResponse.body, { clientIP: '127.0.0.1', transportIP: null });

  const forged = await get({ ...address, headers: {
    [CLIENT_ADDRESS_HEADER]: '198.51.100.42',
    'x-forwarded-for': '192.0.2.42',
  } });
  assert.equal(forged.status, 200);
  assert.deepEqual(forged.body, { clientIP: '127.0.0.1', transportIP: null });

  const direct = await get({ socketPath });
  assert.equal(direct.status, 500);
});
