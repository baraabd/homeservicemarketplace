import { defineConfig, devices } from '@playwright/test';

const api = process.env.E2E_REAL_API;
if (process.env.R34_ACCEPTANCE_SCOPE !== 'isolated-ci' || api !== 'http://127.0.0.1:4010') {
  throw new Error('R34 browser acceptance requires its explicit disposable loopback API.');
}

export default defineConfig({
  testDir: './e2e/r34-reconciliation',
  testMatch: 'reconciliation.real-api.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['line'], ['json', { outputFile: 'test-results/r34-reconciliation-report.json' }]],
  outputDir: 'test-results/r34-reconciliation',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: {
    command: 'pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
