import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';

const WIDTHS = [320, 390, 768, 1440] as const;
for (const language of ['en', 'ar'] as const)
  for (const width of WIDTHS) {
    test(`R35 accessibility: ${language} ${width}px three roles keyboard text resize and reduced motion`, async ({
      world,
    }, info) => {
      const rows = [];
      for (const [actor, route, ready] of [
        ['admin', '/admin/financial-operations', 'financial-operations'],
        [
          'payer',
          '/provider/my-plan?subscriptionId=' +
            world.project.purchases.CANCEL_SUBSCRIPTION.subscriptionId,
          'my-plan-status',
        ],
        ['seeker', '/home', 'service-categories-grid'],
      ] as const) {
        info.annotations.push({ type: 'r35-actor', description: actor });
        const { page } = await world.session(actor);
        await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
        await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
        await page.goto(route);
        // Set the actual supported persisted preference once, then reload. No
        // injected startup hook can conceal failure to persist a later change.
        await page.evaluate((value) => localStorage.setItem('hsm.lang', value), language);
        await page.reload();
        await expect(page.getByTestId(ready)).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', language);
        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        expect(
          await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
        ).toBe(true);
        const overflow = () =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
          );
        expect(await overflow(), `${actor} ${language} ${width}: horizontal page overflow`).toBe(
          true,
        );
        const accessibility = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          accessibility.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact,
            nodes: violation.nodes.length,
          })),
        ).toEqual([]);
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          if (!element || element === document.body || !element.matches(':focus-visible'))
            return false;
          const bounds = element.getBoundingClientRect();
          return (
            bounds.width > 0 &&
            bounds.height > 0 &&
            bounds.top >= 0 &&
            bounds.left >= 0 &&
            bounds.right <= innerWidth + 1
          );
        });
        expect(focused, 'Keyboard focus must remain visible and inside the viewport.').toBe(true);
        // This is explicitly 200% root text resizing, not a claim about OS zoom.
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
        expect(await overflow(), '200% text resizing must preserve page reflow.').toBe(true);
        await expect(page.getByTestId(ready)).toBeVisible();
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
        });
        rows.push({
          actor,
          language,
          direction: language === 'ar' ? 'rtl' : 'ltr',
          width,
          keyboard: true,
          rootTextScalePercent: 200,
          reducedMotion: true,
          wcagViolations: 0,
        });
        // Subsequent business tests exercise their own supported English copy.
        await page.evaluate(() => localStorage.setItem('hsm.lang', 'en'));
        await page.reload();
      }
      await info.attach('r35-accessibility-matrix', {
        contentType: 'application/json',
        body: JSON.stringify({ engine: info.project.name, rows }),
      });
    });
  }
