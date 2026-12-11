import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { ReconciliationRunHistory } from './ReconciliationRunHistory';
import { syntheticRun } from './reconciliation.test-fixtures';

afterEach(cleanup);
describe('window-scoped reconciliation reporting', () => {
  it('does not present a completed run with unmatched observations as accepted reconciliation', () => {
    render(
      <LanguageProvider>
        <ReconciliationRunHistory
          runs={[
            { ...syntheticRun(), state: 'COMPLETED', sourceComplete: true, unmatchedCount: 1 },
          ]}
          status={{
            state: 'FAILED',
            runId: 'run-01',
            lastSuccessAt: null,
            reason: 'RECONCILIATION_EXCEPTIONS_PRESENT',
          }}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Failed');
    expect(screen.getByText('Observations with differences')).toBeVisible();
    expect(screen.queryByText('Selected sandbox window verified')).toBeNull();
    expect(screen.getByText(/does not establish financial or production acceptance/)).toBeVisible();
  });
  it('displays the exact currency and window of a verified sandbox comparison', () => {
    const run = syntheticRun();
    render(
      <LanguageProvider>
        <ReconciliationRunHistory
          runs={[]}
          status={{
            state: 'AVAILABLE',
            runId: run.id,
            lastSuccessAt: run.endsAt,
            reason: 'SANDBOX_WINDOW_VERIFIED',
            scope: { mode: 'SANDBOX', currency: 'SEK', startsAt: run.startsAt, endsAt: run.endsAt },
          }}
        />
      </LanguageProvider>,
    );
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('Selected sandbox window verified');
    expect(screen.getByText('SEK')).toBeVisible();
    expect(screen.getByText('Window start (UTC)')).toBeVisible();
    expect(screen.getByText('Window end (UTC)')).toBeVisible();
  });
});
