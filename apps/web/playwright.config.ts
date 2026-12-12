import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const rootDir = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 45_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3010',
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command:
        'DEMO_MODE=true PORT=4000 ALLOWED_ORIGINS=http://127.0.0.1:3010,http://localhost:3010,http://localhost:3000 LOG_LEVEL=silent node apps/hub/dist/index.js',
      cwd: rootDir,
      url: 'http://127.0.0.1:4000/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @blip/web exec next start -p 3010 -H 127.0.0.1',
      cwd: rootDir,
      url: 'http://127.0.0.1:3010/',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
