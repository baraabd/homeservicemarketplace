import { defineConfig } from '@playwright/test';

// Opt-in against a disposable, seeded R25 stack with email OTP, Mailpit,
// Redis, Socket.IO enabled on API and web, and local ICE only. Set R25_SESSION,
// DATABASE_URL, E2E_BASE_URL, E2E_REAL_API and E2E_MAILPIT for that stack.
// Use http://127.0.0.1:<port> for all three HTTP origins. To exercise a local
// TURN relay, configure the API and set E2E_VOICE_RELAY=1 for the test process.
// Run from the repository root with Chromium installed:
// pnpm --filter @homeservicemarketplace/web exec playwright test --config playwright.voice.config.ts
export default defineConfig({
  testDir: './e2e',
  testMatch: 'voice.real-api.acceptance.ts',
  workers: 1,
  retries: 0,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results/voice',
  reporter: 'list',
  use: {
    browserName: 'chromium',
    actionTimeout: 15_000,
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--allow-loopback-in-peer-connection',
      ],
    },
    // Never capture session cookies, signaling frames or relay credentials.
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
});
