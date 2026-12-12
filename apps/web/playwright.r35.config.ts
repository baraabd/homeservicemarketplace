import { defineConfig } from '@playwright/test';
import { isAbsolute, resolve, relative } from 'node:path';
import { csrfCookieName } from './src/lib/auth-cookie-names';

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`R35 requires ${name}.`);
  return value;
}
const mode = required('R35_EXECUTION_SCOPE');
csrfCookieName(required('E2E_AUTH_COOKIE_PREFIX'));
if (!['ISOLATED_CI', 'AUTHORIZED_HOSTED'].includes(mode))
  throw new Error('R35 execution scope is explicit.');
const web = new URL(required('R35_BROWSER_BASE_URL'));
const api = new URL(required('E2E_REAL_API'));
if (
  [web, api].some(
    (url) => url.username || url.password || url.search || url.hash || url.pathname !== '/',
  )
)
  throw new Error('R35 origins must be canonical.');
if (
  mode === 'ISOLATED_CI' &&
  ([web, api].some((url) => url.protocol !== 'http:' || url.hostname !== '127.0.0.1') ||
    process.env.RUN_DB_INTEGRATION !== '1' ||
    process.env.NODE_ENV !== 'test' ||
    process.env.APP_ENV !== 'test')
)
  throw new Error('R35 CI requires disposable loopback test infrastructure.');
if (mode === 'AUTHORIZED_HOSTED' && [web, api].some((url) => url.protocol !== 'https:'))
  throw new Error('R35 hosted origins require HTTPS.');
const privateDir = required('R35_BROWSER_PRIVATE_DIR');
const reportDir = required('R35_BROWSER_REPORT_DIR');
const credentials = required('R35_BROWSER_CREDENTIALS_FILE');
if (
  ![privateDir, reportDir, credentials].every(isAbsolute) ||
  resolve(credentials) !== resolve(privateDir, 'credentials.json')
)
  throw new Error('R35 private paths must be explicit and bounded.');
for (const [a, b] of [
  [privateDir, reportDir],
  [reportDir, privateDir],
])
  if (!relative(a, b).startsWith('..'))
    throw new Error('R35 raw reports and credentials must remain outside public evidence.');
export default defineConfig({
  testDir: './e2e/post-r18-certification',
  testMatch: '**/*.real-api.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  outputDir: resolve(privateDir, 'test-results'),
  reporter: [['line'], ['json', { outputFile: resolve(privateDir, 'playwright-report.json') }]],
  use: {
    baseURL: web.origin,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    serviceWorkers: 'block',
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: ['chromium', 'firefox', 'webkit'].map((browserName) => ({
    name: browserName,
    use: { browserName: browserName as 'chromium' | 'firefox' | 'webkit' },
  })),
});
