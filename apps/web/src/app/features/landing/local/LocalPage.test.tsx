import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import LocalPage from './LocalPage';

vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => ({ user: null }) }));

describe('Local guide route', () => {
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
