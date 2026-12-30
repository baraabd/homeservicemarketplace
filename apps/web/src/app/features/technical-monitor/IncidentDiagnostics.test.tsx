import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TechnicalIncidentOccurrence } from '@homeservicemarketplace/contracts';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { IncidentDiagnostics } from './IncidentDiagnostics';
import { incidentTitle, diagnosticGuidance } from './technical-copy';

const occurrence: TechnicalIncidentOccurrence = {
  id: 'occurrence-1',
  source: 'SERVER',
  application: 'ADMIN',
  statusCode: 503,
  requestId: '4a62af0d-df33-4001-980f-dc8488298ccb',
  operation: 'api_request',
  onboardingStep: null,
  release: 'r-233',
  diagnosticCode: 'DATABASE_SCHEMA_MISMATCH',
  createdAt: '2026-12-13T15:22:05Z',
  diagnostics: { method: 'GET', durationMs: 0, page: '/admin/users' },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('technical occurrence diagnostics', () => {
  it.each(['DISABLED', 'UNAVAILABLE', 'TIMEOUT'])(
    'guides staff to manual review when scanner reports %s',
    (reason) => {
      const diagnosticCode = 'RECEIPT_SCANNER_' + reason;
      render(
        <IncidentDiagnostics
          incident={{
            code: 'DEPENDENCY_UNAVAILABLE',
            route: '/v1/me/annual-plans/payments',
            occurrences: [
              {
                ...occurrence,
                application: 'PROVIDER',
                statusCode: null,
                requestId: null,
                diagnostics: undefined,
                diagnosticCode,
              },
            ],
            hasMoreOccurrences: false,
          }}
        />,
      );
      expect(screen.getByText(diagnosticCode)).toBeVisible();
      expect(screen.getByText(/ClamAV.*manual review.*Financials.*Receipts/)).toBeVisible();
      expect(
        diagnosticGuidance('DEPENDENCY_UNAVAILABLE', { ...occurrence, diagnosticCode }, 'ar'),
      ).toMatch(/ClamAV.*المراجعة اليدوية.*الماليات.*طلبات الشراء/);
      expect(screen.queryByText('HTTP status')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['MARKET_REGISTRY_MISSING', 'الدول المعتمدة', 'approved countries'],
    ['NO_POLICY_IN_FORCE', 'سياسة التحقق', 'verification policy'],
  ])('explains how to restore provider onboarding for %s', (diagnosticCode, ar, en) => {
    const entry = { ...occurrence, diagnosticCode };
    expect(diagnosticGuidance('DEPENDENCY_UNAVAILABLE', entry, 'ar')).toContain(ar);
    expect(diagnosticGuidance('DEPENDENCY_UNAVAILABLE', entry, 'en')).toContain(en);
  });

  it('distinguishes actionable operations on the same page in both languages', () => {
    expect(incidentTitle('CLIENT_RUNTIME_ERROR', '/admin/users', 'ar', 'query_load')).toBe(
      'تعذر تحميل بيانات الصفحة',
    );
    expect(incidentTitle('CLIENT_RUNTIME_ERROR', '/admin/users', 'en', 'mutation_execute')).toBe(
      'Change could not be completed',
    );
    expect(incidentTitle('NETWORK_ERROR', '/startup/auth', 'ar')).toContain('المصادقة');
    expect(incidentTitle('INTERNAL_ERROR', '/v1/me/requests', 'en', null)).not.toContain(
      'publication',
    );
    for (const language of ['ar', 'en'] as const) {
      expect(
        diagnosticGuidance(
          'NETWORK_ERROR',
          { ...occurrence, operation: 'realtime_connection', diagnosticCode: null },
          language,
        ),
      ).toContain('Socket.IO');
    }
  });

  it('connects network details to the exact occurrence and copies only its reference', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(
      <IncidentDiagnostics
        incident={{
          code: 'INTERNAL_ERROR',
          route: '/v1/admin/users/:id',
          occurrences: [occurrence],
          hasMoreOccurrences: false,
        }}
      />,
    );
    expect(screen.getByText('Admin app')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Network' })).toBeVisible();
    for (const value of [
      'GET /v1/admin/users/:id',
      '503',
      '0 ms',
      '/admin/users',
      'api_request',
      'r-233',
      'DATABASE_SCHEMA_MISMATCH',
    ])
      expect(screen.getByText(value)).toBeVisible();
    expect(screen.getByText(/applied database migrations/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy reference' }));
    expect(await screen.findByText('Reference copied.')).toBeVisible();
    expect(writeText.mock.calls).toEqual([[occurrence.requestId]]);
  });

  it('shows Arabic console coordinates without rendering raw browser values or assuming an HTTP response', () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    const diagnostics = {
      errorType: 'TypeError',
      script: 'HomeScreen.tsx',
      line: 94,
      column: 11,
      message: 'private error text',
      stack: 'private stack',
    } as const;
    render(
      <LanguageProvider>
        <IncidentDiagnostics
          incident={{
            code: 'CLIENT_RUNTIME_ERROR',
            route: '/home',
            occurrences: [
              {
                ...occurrence,
                source: 'FRONTEND',
                application: 'SEEKER',
                operation: 'page_render',
                statusCode: null,
                diagnosticCode: null,
                diagnostics,
              },
            ],
            hasMoreOccurrences: false,
          }}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole('heading', { name: /Console/ })).toBeVisible();
    for (const value of [
      'تطبيق العميل',
      'TypeError',
      'HomeScreen.tsx',
      '94',
      '11',
      '/home',
      'مرجع الحدث',
    ])
      expect(screen.getByText(value)).toBeVisible();
    expect(screen.queryByText(/private|رمز الاستجابة|Network/)).not.toBeInTheDocument();
  });

  it('keeps older sources independent and explains a missing application without guessing', () => {
    const previous = {
      ...occurrence,
      id: 'old',
      application: undefined,
      diagnosticCode: null,
      diagnostics: undefined,
      requestId: null,
    };
    render(
      <IncidentDiagnostics
        incident={{
          code: 'DEPENDENCY_UNAVAILABLE',
          route: '/v1/me',
          occurrences: [occurrence, previous],
          hasMoreOccurrences: true,
        }}
      />,
    );
    expect(screen.getByText('Admin app').closest('details')).toHaveAttribute('open');
    expect(screen.getByText('Unknown').closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText(/too little context/)).toBeInTheDocument();
    expect(screen.getByText(/dependency health/)).toBeInTheDocument();
    expect(screen.getByText(/Only recent occurrences/)).toBeVisible();
  });

  it('preserves an offline report and a selectable reference without clipboard access', async () => {
    vi.stubGlobal('navigator', {});
    render(
      <IncidentDiagnostics
        incident={{
          code: 'NETWORK_ERROR',
          route: '/v1/me',
          occurrences: [
            {
              ...occurrence,
              source: 'FRONTEND',
              application: 'PROVIDER',
              diagnosticCode: null,
              statusCode: null,
              diagnostics: { online: false, durationMs: 1242 },
            },
          ],
          hasMoreOccurrences: false,
        }}
      />,
    );
    expect(screen.getByText('Provider app')).toBeVisible();
    expect(screen.getByText('Offline')).toBeVisible();
    expect(screen.getByText(/browser reported being offline/)).toBeVisible();
    expect(screen.queryByText('HTTP status')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy reference' }));
    expect(await screen.findByText(/copy the reference manually/)).toBeVisible();
    expect(screen.getByText(occurrence.requestId!)).toBeVisible();
  });
});
