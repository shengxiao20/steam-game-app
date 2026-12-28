import { defineConfig } from '@playwright/test';

const url = process.env.LIBRARY_TEST_DATABASE_URL;
if (!url || !['/library_verify','/steam_forum_test'].includes(new URL(url).pathname)) throw Error('Use an isolated migrated test database');
const baseURL = 'http://localhost:3200';
const api = 'http://127.0.0.1:3201';
export default defineConfig({
  testDir: './tests/library-browser',
  workers: 1,
  timeout: 60000,
  use: { baseURL, channel: process.env.LIBRARY_BROWSER || 'chrome' },
  webServer: [
    { command: 'node --env-file=.env apps/api/dist/main.js', url: api + '/api/health',
      env: { DATABASE_URL: url, API_PORT: '3201', APP_ORIGIN: baseURL, NODE_ENV: 'test' } },
    { command: 'node --env-file=.env apps/web/.output/server/index.mjs', url: baseURL,
      env: { NUXT_API_ORIGIN: api, NITRO_PORT: '3200' } },
  ],
});
