import { defineConfig } from '@playwright/test';

// Deliberately no webServer or baseURL: these tests open real local files.
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/offline',
  workers: 1,
  use: { headless: true, viewport: { width: 1440, height: 1000 } }
});
