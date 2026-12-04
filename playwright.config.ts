import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  // Durable fsync-backed writes and cold route compilation can exceed the default 5s.
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true
  },
  webServer: {
    command:
      'rm -rf .playwright-data && ENZYME_DATA_FILE=.playwright-data/project.json ENZYME_JIRA_BASE_URL= ENZYME_JIRA_PAT= pnpm run dev --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 120_000
  }
});
