import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  forbidOnly: true,
  // A retry would hide an unreliable release.
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../.release-verify/playwright-report' }]],
  outputDir: '../.release-verify/test-results',
  // WebKit is the engine of Safari. It found a blank page that Chromium did not show.
  projects: (['chromium', 'webkit', 'firefox'] as const).map((name) => ({ name, use: { browserName: name } })),
  use: {
    baseURL: process.env.ADPULSE_E2E_URL || 'http://localhost:8788',
    viewport: { width: 1440, height: 1000 },
    // The trace of a failed run holds demo credentials only. The demo is synthetic and disposable.
    trace: 'retain-on-failure',
  },
});
