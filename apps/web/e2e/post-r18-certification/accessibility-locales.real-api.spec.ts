import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { captureFailureLayout } from './failure-layout';

const LANGUAGE_CONTROLS = {
  admin: { en: 'Switch to Arabic', ar: 'التغيير إلى الإنجليزية' },
  payer: { en: 'Switch to Arabic', ar: 'التبديل إلى الإنجليزية' },
  seeker: {
    en: 'Switch language to العربية (current: English)',
    ar: 'تبديل اللغة إلى English (الحالية: العربية)',
  },
} as const;

async function selectLanguage(
  page: Page,
  actor: keyof typeof LANGUAGE_CONTROLS,
  language: 'en' | 'ar',
) {
  const labels = LANGUAGE_CONTROLS[actor];
  const control = page
    .getByRole('button', { name: labels.en, exact: true })
    .or(page.getByRole('button', { name: labels.ar, exact: true }));
  await expect(control).toHaveCount(1);
  await expect(control).toBeVisible();
  const currentLabel = await control.getAttribute('aria-label');
  expect([labels.en, labels.ar]).toContain(currentLabel);
  if (currentLabel !== labels[language]) await control.click();
  await expect(control).toHaveAttribute('aria-label', labels[language]);
  await expect(page.locator('html')).toHaveAttribute('lang', language);
  await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('hsm.lang'))).toBe(language);
  return control;
}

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
        await expect(page.getByTestId(ready)).toBeVisible();
        // Use the mounted UI so an early storage write cannot race the provider's
        // initial persistence effect. Reload must retain this genuine user change.
        const languageControl = await selectLanguage(page, actor, language);
        await page.reload();
        await expect(page.getByTestId(ready)).toBeVisible();
        await expect(languageControl).toHaveAttribute(
          'aria-label',
          LANGUAGE_CONTROLS[actor][language],
        );
        await expect
          .poll(() => page.evaluate(() => localStorage.getItem('hsm.lang')))
          .toBe(language);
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
        const recordReflowFailure = async (scalePercent: 100 | 200) => {
          try {
            const layout = await captureFailureLayout(page, actor);
            info.annotations.push({
              type: 'r35-reflow',
              description: JSON.stringify({ actor, scalePercent, ...layout }),
            });
          } catch {
            // Diagnostic collection must never replace the original failing assertion.
          }
        };
        const initialReflow = await overflow();
        if (!initialReflow) await recordReflowFailure(100);
        expect(initialReflow, `${actor} ${language} ${width}: horizontal page overflow`).toBe(true);
        const accessibility = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        if (accessibility.violations.length) {
          info.annotations.push({
            type: 'r35-accessibility-rules',
            description: JSON.stringify({
              actor,
              violations: accessibility.violations.map((violation) => ({
                id: violation.id,
                impact: violation.impact,
                nodes: violation.nodes.length,
                ...(violation.id === 'color-contrast'
                  ? {
                      colors: violation.nodes
                        .flatMap((node) => [...node.any, ...node.all, ...node.none])
                        .flatMap((check) => {
                          const data = check.data as Record<string, unknown> | null;
                          if (
                            !data ||
                            typeof data.fgColor !== 'string' ||
                            typeof data.bgColor !== 'string' ||
                            !/^#[a-f0-9]{6}$/iu.test(data.fgColor) ||
                            !/^#[a-f0-9]{6}$/iu.test(data.bgColor) ||
                            typeof data.contrastRatio !== 'number' ||
                            !Number.isFinite(data.contrastRatio)
                          )
                            return [];
                          return [
                            {
                              foreground: data.fgColor,
                              background: data.bgColor,
                              contrastRatio: data.contrastRatio,
                            },
                          ];
                        })
                        .slice(0, 4),
                    }
                  : {}),
              })),
            }),
          });
        }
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
        const resizedReflow = await overflow();
        if (!resizedReflow) await recordReflowFailure(200);
        expect(resizedReflow, '200% text resizing must preserve page reflow.').toBe(true);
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
        await selectLanguage(page, actor, 'en');
        await page.reload();
        await expect(page.getByTestId(ready)).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      }
      await info.attach('r35-accessibility-matrix', {
        contentType: 'application/json',
        body: JSON.stringify({ engine: info.project.name, rows }),
      });
    });
  }
