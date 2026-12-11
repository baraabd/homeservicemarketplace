import type { Page } from '@playwright/test';

const ADMIN_TARGETS = [
  ['ADMIN_WORKSPACE_NAV', 'nav[aria-label]:has(> button[aria-current="page"])'],
  ['ADMIN_HEADER_BACK', '[data-testid="financial-operations"] > header > a'],
  ['ADMIN_HEADER_ACTIONS', '[data-testid="financial-operations"] > header > div'],
  ['ADMIN_REFRESH', '[data-testid="financial-operations"] > div > button'],
  [
    'ADMIN_TYPE_FILTER',
    '[data-testid="financial-operations"] section[aria-labelledby="financial-records-title"] > div > label:nth-of-type(1) > select',
  ],
  [
    'ADMIN_CURRENCY_FILTER',
    '[data-testid="financial-operations"] section[aria-labelledby="financial-records-title"] > div > label:nth-of-type(2) > select',
  ],
  ['ADMIN_INTEGRATION_LINKS', '[data-testid="financial-operations"] > aside'],
  [
    'ADMIN_EXCEPTION_PAGINATION',
    '[data-testid="financial-operations"] section[aria-labelledby="reconciliation-title"] > div:has(> button)',
  ],
  ['ADMIN_MAIN', '[data-testid="financial-operations"]'],
  [
    'ADMIN_LEDGER',
    '[data-testid="financial-operations"] section[aria-labelledby="ledger-totals-title"]',
  ],
  [
    'ADMIN_PENDING_TOTALS',
    '[data-testid="financial-operations"] section[aria-labelledby="pending-totals-title"]',
  ],
  ['ADMIN_RECORDS_CARDS', '[data-testid="financial-records-cards"]'],
  ['ADMIN_RECORDS_TABLE', '[data-testid="financial-records-table"]'],
  [
    'ADMIN_RECONCILIATION',
    '[data-testid="financial-operations"] section[aria-labelledby="reconciliation-title"]',
  ],
] as const;

type LayoutLabel = (typeof ADMIN_TARGETS)[number][0];
type ElementGeometry = {
  label: LayoutLabel;
  count: number;
  left?: number;
  right?: number;
  width?: number;
  clientWidth?: number;
  scrollWidth?: number;
};

export type FailureLayout = {
  viewportWidth: number;
  scrollWidth: number;
  rootFontSize: number;
  elements: ElementGeometry[];
};

/** Read only after a reflow failure; never collect DOM content or choose an ambiguous match. */
export async function captureFailureLayout(page: Page, actor: string): Promise<FailureLayout> {
  return page.evaluate(
    (targets) => {
      function number(value: number, min: number, max: number) {
        if (!Number.isFinite(value) || value < min || value > max) {
          throw new Error('R35_LAYOUT_GEOMETRY_OUT_OF_RANGE');
        }
        return Math.round(value * 100) / 100;
      }

      const root = document.documentElement;
      return {
        viewportWidth: number(root.clientWidth, 0, 100_000),
        scrollWidth: number(root.scrollWidth, 0, 100_000),
        rootFontSize: number(Number.parseFloat(getComputedStyle(root).fontSize), 0, 1024),
        elements: targets.map(([label, selector]): ElementGeometry => {
          const matches = document.querySelectorAll<HTMLElement>(selector);
          const count = number(matches.length, 0, 10_000);
          if (count !== 1) return { label, count };
          const element = matches[0];
          const bounds = element.getBoundingClientRect();
          return {
            label,
            count,
            left: number(bounds.left, -100_000, 100_000),
            right: number(bounds.right, -100_000, 100_000),
            width: number(bounds.width, 0, 100_000),
            clientWidth: number(element.clientWidth, 0, 100_000),
            scrollWidth: number(element.scrollWidth, 0, 100_000),
          };
        }),
      };
    },
    actor === 'admin' ? ADMIN_TARGETS : [],
  );
}
