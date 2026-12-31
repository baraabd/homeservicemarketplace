import { test, expect } from '@playwright/test';
import { expectNoHorizontalPageOverflow, seedLanguage, stubApi } from './fixtures';
import {
  INTAKE_TEST_CATALOG,
  intakeTestView,
} from '../src/app/features/request-intake/testFixtures';

const items = [
  ['ac-repair', 'التكييف', 'Air conditioning'],
  ['electrical', 'الكهرباء', 'Electrical'],
  ['plumbing', 'التمديدات الصحية', 'Plumbing'],
  ['flooring', 'الأرضيات', 'Flooring'],
  ['carpentry', 'النجارة', 'Carpentry'],
  ['painting', 'الدهان', 'Painting'],
  ['appliance-repair', 'صيانة الأجهزة', 'Appliance repair'],
  ['cleaning', 'التنظيف', 'Cleaning'],
].map(([slug, labelAr, labelEn]) => ({ id: 'cat-' + slug, slug, labelAr, labelEn, isLeaf: true }));

const catalog = {
  '/v1/services/activity': {
    asOf: new Date().toISOString(),
    requests: 15,
    offers: null,
    completed: 5,
  },
  '/v1/services/annual-plans': [],
  '/v1/services': { items },
};

test('switches roles without publishing, leaking an address, or losing the customer description', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, { me: null, extra: catalog });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const hero = page.locator('.bm-hero');
  const spots = hero.locator('.bm-house-spot');
  await expect(spots).toHaveCount(8);
  await expect(page.locator('.bm-activity')).toContainText('طلبات منشورة');
  const description = 'المكيف شغال بس ما عم يبرد';
  await hero.getByRole('textbox').fill(description);
  await expect(page.getByTestId('service-ac-repair')).toBeVisible();
  await expect(page.getByTestId('service-plumbing')).toHaveCount(0);
  await hero.getByRole('button', { name: 'أنا مهني' }).click();
  await hero.getByRole('button', { name: 'الكهرباء' }).click();
  await expect(hero.getByRole('combobox')).toHaveValue('cat-electrical');
  await hero.getByRole('textbox').fill('حلب');
  await expect(hero.locator('.bm-example')).toContainText('حلب');
  await expect(hero.locator('.bm-example')).toContainText('القاطع');
  await expectNoHorizontalPageOverflow(page);
  await page.reload();
  await expect(hero.getByRole('button', { name: 'أنا مهني' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await hero.getByRole('button', { name: 'أحتاج خدمة' }).click();
  await hero.getByRole('textbox').fill(description);
  await hero.getByRole('button', { name: 'أنا مهني' }).click();
  await hero.getByRole('button', { name: 'أحتاج خدمة' }).click();
  await expect(hero.getByRole('textbox')).toHaveValue(description);
  expect(
    await page.evaluate(() => JSON.stringify([history.state, sessionStorage, localStorage])),
  ).not.toContain(description);
  expect(page.url()).not.toContain(encodeURIComponent('حلب'));
  await expectNoHorizontalPageOverflow(page);
});

test('one click restores the exact local draft, with no draft data in history', async ({
  page,
}) => {
  await seedLanguage(page, 'en');
  await stubApi(page, { me: null, extra: catalog });
  await page.goto('/');
  const hero = page.locator('.bm-hero');
  await hero
    .getByRole('group', { name: 'Choose a service on the house' })
    .getByRole('button', { name: 'Plumbing' })
    .click();
  await hero.getByRole('textbox').fill('Saved private description');
  await hero.getByRole('button', { name: 'Get offers' }).click();
  await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue(
    'Saved private description',
  );
  await page.goBack();
  await page.getByRole('button', { name: 'Resume unfinished request' }).click();
  await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue(
    'Saved private description',
  );
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(
    'Saved private description',
  );
});

test('authenticated draft opens from a fresh owner-scoped intake read', async ({ page }) => {
  await seedLanguage(page, 'en');
  const draft = intakeTestView();
  await stubApi(page, {
    me: {
      id: 'customer-1',
      firstName: 'Sam',
      lastName: 'Lee',
      roles: ['customer'],
      email: 'sam@example.test',
      status: 'ACTIVE',
      permissions: [],
    },
    extra: {
      ...catalog,
      '/v1/me/request-intakes/templates': INTAKE_TEST_CATALOG,
      '/v1/me/request-intakes/intake-owned': draft,
      '/v1/me/request-intakes': { items: [draft] },
    },
  });
  await page.goto('/');
  const resume = page.getByRole('button', { name: 'Resume unfinished request' });
  await expect(resume).toBeVisible();
  await expect(resume).toHaveAccessibleDescription(/eligible professionals/);
  await expect(page.locator('.bm-hero')).not.toContainText(draft.description);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/me/request-intakes/intake-owned', async (route) => {
    await pending;
    await route.fallback();
  });
  const loaded = page.waitForRequest((r) =>
    r.url().endsWith('/v1/me/request-intakes/intake-owned'),
  );
  try {
    await resume.click();
    await loaded;
    await expect(page.getByRole('dialog')).toContainText('Loading the questions');
    await expect(page.getByRole('dialog').locator('textarea')).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole('dialog')).toContainText('Where do you see the leak?');
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('intake-owned');
});
