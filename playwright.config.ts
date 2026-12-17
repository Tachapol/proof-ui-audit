import { defineConfig, devices } from '@playwright/test';

const externalOrigin = process.env.PROOFUI_E2E_ORIGIN;
const defaultDataDir = process.env.PROOFUI_PROJECT_DATA_DIR ?? '/tmp/proofui-e2e-default-data';

export default defineConfig({
  testDir: './tests',
  timeout: 90000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: externalOrigin ?? 'http://localhost:3123',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: externalOrigin ? undefined : {
    command: 'npm run dev',
    env: {
      PROOFUI_PROJECT_AUDIT_ORIGIN: 'http://127.0.0.1:3123',
      PROOFUI_PROJECT_DATA_DIR: defaultDataDir,
    },
    url: 'http://localhost:3123',
    reuseExistingServer: !process.env.CI && process.env.PROOFUI_REUSE_EXISTING_SERVER === '1',
    timeout: 120000,
  },
});
