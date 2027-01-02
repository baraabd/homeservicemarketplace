import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext';
import Tools from './Tools';

afterEach(() => localStorage.removeItem('hsm.lang'));

it.each([
  ['ar', 'صافي العرض', 'ل.س', 'ليرة سورية'],
  ['en', 'Quote margin', 'SYP', 'SYP'],
] as const)(
  'uses Syrian pounds throughout the %s quote margin calculator',
  (lang, tab, unit, suffix) => {
    render(
      <LanguageProvider fallback={lang}>
        <Tools />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: tab }));
    const inputs = screen.getAllByRole('textbox');
    expect(inputs).toHaveLength(3);
    inputs.forEach((input, i) => {
      expect(input.closest('label')).toHaveTextContent(unit);
      fireEvent.change(input, { target: { value: ['1500000', '200000', '0'][i] } });
    });
    expect(screen.getByRole('status')).toHaveTextContent('1,300,000 ' + suffix);
  },
);
