import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import apps from '../mobile-apps.json' with { type: 'json' };
import { externalPath } from './mobile-policy.mjs';
import { evidence, fingerprintFile } from './mobile-evidence.mjs';
import { publishDiagnostics } from './mobile-diagnostics.mjs';
import { webSymbols } from './web-symbols.mjs';
import { stageWeb } from './web-diagnostics.mjs';

const previews = [
  ['seeker', '/explore', 'ماذا تحتاج؟'],
  ['provider', '/explore/pro', 'اعرض شغلك، واختر الطلبات التي تناسبك'],
];

async function previewRole(page, origin, role, path, heading) {
  await page.getByTestId('app-card-' + role).click({ timeout: 15000 });
  await page.waitForURL(origin + path, { timeout: 15000 });
  const title = page.locator('html[dir=rtl]').getByText(heading, { exact: true });
  await title.waitFor({ timeout: 15000 });
  await page.context().setOffline(true);
  await page.locator('dialog.offline-screen[open][dir=rtl]').waitFor({ timeout: 5000 });
  await page.context().setOffline(false);
  await page.locator('dialog.offline-screen').waitFor({ state: 'hidden', timeout: 5000 });
  await page
    .getByText('عاد الاتصال بالإنترنت', { exact: true })
    .waitFor({ state: 'hidden', timeout: 10000 });
  await title.waitFor({ timeout: 15000 });
  await page.evaluate(() => globalThis.document.fonts.ready.then(() => true));
}

async function exercise(browser, origin, app, report, temp) {
  const page = await browser.newPage({
    locale: 'ar-SY',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const errors = [];
  let crashed = false;
  page.on('pageerror', (error) => {
    crashed = true;
    if (errors.length < 50) errors.push((error.stack ?? error.message).slice(0, 8192));
  });
  page.on('crash', () => {
    crashed = true;
    errors.push('Fatal renderer crash');
  });
  page.on('console', (event) => {
    if (
      event.type() === 'error' &&
      errors.length < 50 &&
      !event.text().startsWith('Failed to load resource')
    )
      errors.push('Console error ' + event.text().slice(0, 2048));
  });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.addInitScript(() => globalThis.localStorage.setItem('hsm.lang', 'ar'));
  try {
    // Visit both entry points in the same browser session and return to the
    // selector each time, so one role cannot silently replace the other.
    await page.goto(origin + '/select');
    for (const [role, path, heading] of previews) {
      try {
        await previewRole(page, origin, role, path, heading);
      } finally {
        try {
          const name = role + '-web.png';
          const screen = join(temp, name);
          await page.screenshot({ path: screen, animations: 'disabled', timeout: 5000 });
          report.keep(screen, name);
        } catch {
          report.log('No browser screenshot available for ' + role);
        }
      }
      await page.locator('header a[href="/select"]').click({ timeout: 15000 });
      await page.waitForURL(origin + '/select', { timeout: 15000 });
    }
    if (crashed) throw new Error('Uncaught web application error');
  } finally {
    await page.close();
    await publishDiagnostics(
      {
        env: process.env,
        platform: 'web',
        surface: app.surface,
        evidenceDir: report.dir,
        outputDir: report.dir,
      },
      [{ text: errors.join('\n') }],
    );
  }
}

async function smoke(dist, root, privateDir, maps) {
  const server = await preview({
    configFile: false,
    root: dist,
    build: { outDir: dist },
    preview: { host: '127.0.0.1', port: 0, open: false },
    logLevel: 'error',
  });
  try {
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
      for (const app of apps) {
        const dir = join(root, app.surface);
        mkdirSync(dir, { mode: 0o700 });
        const report = evidence({ ...process.env, MOBILE_EVIDENCE_DIR: dir }, app, 'web', dir);
        let passed = false;
        try {
          report.keep(maps, webSymbols);
          report.stage('web', fingerprintFile(join(dist, 'index.html')));
          await exercise(browser, origin, app, report, privateDir);
          report.stage('browser', { status: 'passed' });
          passed = true;
        } finally {
          report.finish(passed);
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

if (import.meta.main) {
  const [dist, root] = process.argv.slice(2).map((path) => externalPath({ path }, 'path', true));
  const privateDir = join(root, 'private');
  mkdirSync(privateDir, { mode: 0o700 });
  try {
    const maps = stageWeb(dist, privateDir);
    await smoke(dist, root, privateDir, maps);
  } finally {
    rmSync(privateDir, { recursive: true, force: true });
  }
}
