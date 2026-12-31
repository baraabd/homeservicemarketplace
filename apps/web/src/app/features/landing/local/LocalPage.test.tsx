import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import LocalPage from './LocalPage';
import { localPages } from './content';
import { publicPages } from '../../../../../search-build';

vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => ({ user: null }) }));

describe('Local guide route', () => {
  it('publishes the two Aleppo guides with distinct local examples and live internal routes', () => {
    const inventory = publicPages();
    const routes = new Set(inventory.map((page) => page.path));
    for (const ar of [true, false]) {
      const [city, ac] = localPages(ar).filter((page) => page.catalogCity === 'Aleppo');
      expect(city.path).toBe('/cities/aleppo');
      expect(city.title).toContain(ar ? 'خدمات منزلية في حلب' : 'Home services in Aleppo');
      expect(city.sections.map((s) => s.text).join(' ')).toContain(
        ar ? 'حلب الجديدة' : 'New Aleppo',
      );
      expect(ac.path).toBe('/cities/aleppo/ac-repair');
      expect(ac.title).toContain(ar ? 'فني تكييف في حلب' : 'AC technician in Aleppo');
      expect(ac.sections.map((s) => s.text).join(' ')).toContain(
        ar ? 'المتر الإضافي' : 'extra metre',
      );
      expect(city.links.map((l) => l.href)).toEqual(
        expect.arrayContaining([ac.path, '/services/painting', '/apps/customer']),
      );
      expect(ac.links.map((l) => l.href)).toContain('/guides');
      for (const page of [city, ac]) {
        if (ar) expect(inventory.find((p) => p.path === page.path)).toEqual(page);
        for (const link of page.links) expect(routes.has(link.href.split('#')[0])).toBe(true);
      }
    }
  });

  it('marks unknown pairs noindex and restores a single localized canonical on navigation', () => {
    render(
      <MemoryRouter initialEntries={['/cities/aleppo/plumbing']}>
        <LanguageProvider fallback="ar">
          <LocalPage />
        </LanguageProvider>
      </MemoryRouter>,
    );
    expect(document.head.querySelector('meta[name=robots]')).toHaveAttribute('content', 'noindex');
    fireEvent.click(screen.getByRole('link', { name: 'تصفّح أدلّة المدن' }));
    expect(document.head.querySelector('meta[name=robots]')).toBeNull();
    expect(screen.getByRole('link', { name: 'خدمات منزلية في دمشق' })).toHaveAttribute(
      'href',
      '/cities/damascus',
    );
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByRole('link', { name: 'Home services in Damascus' })).toHaveAttribute(
      'href',
      '/cities/damascus',
    );
    expect(document.head.querySelectorAll('link[rel=canonical]')).toHaveLength(1);
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toMatch(
      /\/cities$/,
    );
  });
});
