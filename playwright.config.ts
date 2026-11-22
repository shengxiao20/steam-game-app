import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30000,
  use: { baseURL: 'http://localhost:3100', channel: 'chrome', trace: 'retain-on-failure' },
  webServer: [
    { command: 'node --env-file=.env tests/e2e-api.mjs', url: 'http://127.0.0.1:3101/api/health',
      reuseExistingServer: false, timeout: 30000, gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 } },
    { command: 'npm run start:web', url: 'http://localhost:3100', reuseExistingServer: false, timeout: 30000,
      env: { NUXT_API_ORIGIN: 'http://127.0.0.1:3101', NITRO_PORT: '3100' },
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 } },
  ],
});
