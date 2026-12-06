import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  ProviderProfileCorrection,
  ProviderProfileCorrectionsView,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { ReviewProfileCorrections } from '../components/ReviewProfileCorrections';

const PATH = '/v1/admin/providers/provider-1/profile-corrections';
const fields = ['yearsOfExperience', 'professionSince'] as const;
const approved = {
  displayName: 'Ada Provider',
  headline: 'Plumber',
  bio: null,
  yearsOfExperience: null,
  professionSince: null,
};
const requested: ProviderProfileCorrection = {
  id: 'correction-1',
  providerProfileId: 'provider-1',
  status: 'REQUESTED',
  revision: 'request-revision',
  fields: [...fields],
  reasonCode: 'INFORMATION_UNCLEAR',
  providerMessage: 'Please enter your experience.',
  previousValues: { yearsOfExperience: null, professionSince: null },
  proposedValues: null,
  responseMessage: null,
  requestedAt: '2026-12-06T08:00:00.000Z',
  submittedAt: null,
  decidedAt: null,
  decisionReasonCode: null,
  decisionMessage: null,
  availableActions: ['cancel'],
};
let view: ProviderProfileCorrectionsView;
let mock: MockAdapter;
let qc: QueryClient;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('hsm.lang', 'en');
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view = {
    providerProfileId: 'provider-1',
    current: approved,
    revision: 'profile-revision',
    canRequest: true,
    unavailableReason: null,
    requests: [],
    historyTruncated: false,
  };
  mock = new MockAdapter(api);
  mock.onGet(PATH).reply(() => [200, view]);
});
afterEach(() => {
  mock.restore();
  qc.clear();
  vi.restoreAllMocks();
});

function mount({
  lang = 'en',
  readOnly = false,
  onChanged = vi.fn(async () => undefined),
}: { lang?: 'en' | 'ar'; readOnly?: boolean; onChanged?: () => Promise<unknown> } = {}) {
  localStorage.setItem('hsm.lang', lang);
  return render(
    <LanguageProvider>
      <QueryClientProvider client={qc}>
        <ReviewProfileCorrections
          providerProfileId="provider-1"
          fields={fields}
          lang={lang}
          readOnly={readOnly}
          onChanged={onChanged}
        />
      </QueryClientProvider>
    </LanguageProvider>,
  );
}
async function openRequest(lang: 'en' | 'ar' = 'en') {
  fireEvent.click(
    await screen.findByRole('button', {
      name: lang === 'ar' ? 'طلب تصحيح من المهني' : 'Request a correction from the provider',
    }),
  );
  fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), {
    target: { value: 'Please enter your experience.' },
  });
}

describe('independent admin profile correction workflow', () => {
  it.each(['en', 'ar'] as const)(
    'requests the experience pair for an accepted legacy profile in %s without returning onboarding',
    async (lang) => {
      mock.onPost(PATH).reply((config) => {
        expect(JSON.parse(config.data)).toMatchObject({
          fields,
          expectedRevision: 'profile-revision',
          providerMessage: 'Please enter your experience.',
        });
        view = {
          ...view,
          canRequest: false,
          unavailableReason: 'ACTIVE_REQUEST_EXISTS',
          requests: [requested],
        };
        return [200, { changed: true, view }];
      });
      mount({ lang });
      await openRequest(lang);
      expect(screen.getByRole('dialog')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      fireEvent.click(screen.getByTestId('profile-correction-confirm'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const card = await screen.findByRole('article');
      expect(card).toHaveTextContent(
        lang === 'ar' ? 'بانتظار تصحيح المهني' : 'Awaiting provider correction',
      );
      expect(view.current).toEqual(approved);
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0].url).toBe(PATH);
      expect(mock.history.patch).toHaveLength(0);
    },
  );

  it.each(['approve', 'reject'] as const)(
    'shows the submitted comparison and records %s with its exact revision',
    async (action) => {
      const proposal: ProviderProfileCorrection = {
        ...requested,
        status: 'SUBMITTED',
        revision: 'submitted-revision',
        proposedValues: { yearsOfExperience: 8, professionSince: null },
        responseMessage: 'Eight years in plumbing.',
        availableActions: ['approve', 'reject', 'cancel'],
      };
      view = {
        ...view,
        canRequest: false,
        unavailableReason: 'ACTIVE_REQUEST_EXISTS',
        requests: [proposal],
      };
      mock.onPost(`${PATH}/correction-1/decide`).reply((config) => {
        const body = JSON.parse(config.data);
        expect(body).toMatchObject({
          decision: action === 'approve' ? 'APPROVED' : 'REJECTED',
          expectedRevision: 'submitted-revision',
          providerMessage: 'Reviewed the proposed experience.',
        });
        expect(body.idempotencyKey).toEqual(expect.any(String));
        view = {
          ...view,
          canRequest: true,
          unavailableReason: null,
          requests: [
            {
              ...proposal,
              status: body.decision,
              availableActions: [],
              decisionMessage: body.providerMessage,
            },
          ],
        };
        return [200, { changed: true, view }];
      });
      mount();
      const proposalRegion = await screen.findByRole('region', {
        name: 'Information proposed by the provider',
      });
      expect(proposalRegion).toHaveTextContent('8');
      fireEvent.click(
        screen.getByRole('button', {
          name:
            action === 'approve' ? 'Approve corrected information' : 'Reject corrected information',
        }),
      );
      const dialog = within(screen.getByRole('dialog'));
      expect(
        dialog.getByRole('region', { name: 'Information proposed by the provider' }),
      ).toHaveTextContent('8');
      fireEvent.change(dialog.getByRole('textbox'), {
        target: { value: 'Reviewed the proposed experience.' },
      });
      fireEvent.click(screen.getByTestId('profile-correction-confirm'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mock.history.post).toHaveLength(1);
    },
  );

  it('preserves a conflicting message and blocks retry until the reviewer refreshes', async () => {
    mock.onPost(PATH).reply(409, {});
    mount();
    await openRequest();
    fireEvent.click(screen.getByTestId('profile-correction-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed');
    expect(screen.getByRole('textbox')).toHaveValue('Please enter your experience.');
    expect(screen.getByTestId('profile-correction-confirm')).toBeDisabled();
    expect(screen.queryByText(/was recorded and is visible/)).not.toBeInTheDocument();
  });

  it('reuses the idempotency key on an unchanged uncertain transport retry', async () => {
    mock.onPost(PATH).replyOnce(503, {}).onPost(PATH).reply(200, { changed: false, view });
    mount();
    await openRequest();
    fireEvent.click(screen.getByTestId('profile-correction-confirm'));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByTestId('profile-correction-confirm'));
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    expect(JSON.parse(mock.history.post[0].data).idempotencyKey).toBe(
      JSON.parse(mock.history.post[1].data).idempotencyKey,
    );
  });

  it('reports an acknowledged command separately from a failed profile refresh', async () => {
    mock.onPost(PATH).reply(200, {
      changed: true,
      view: {
        ...view,
        requests: [requested],
        canRequest: false,
        unavailableReason: 'ACTIVE_REQUEST_EXISTS',
      },
    });
    mount({
      onChanged: async () => {
        throw new Error('refresh failed');
      },
    });
    await openRequest();
    fireEvent.click(screen.getByTestId('profile-correction-confirm'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('status')).toHaveTextContent('do not send the decision again');
    expect(mock.history.post).toHaveLength(1);
  });

  it('keeps decisions disabled while the parent profile is being refreshed', async () => {
    mount({ readOnly: true });
    expect(
      await screen.findByRole('button', { name: 'Request a correction from the provider' }),
    ).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('clears stale controls on access denial and still permits a fresh read', async () => {
    mount();
    await screen.findByRole('button', { name: 'Request a correction from the provider' });
    mock.onGet(PATH).reply(403, {});
    fireEvent.click(screen.getByRole('button', { name: 'Refresh corrections' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot request');
    expect(
      screen.queryByRole('button', { name: 'Request a correction from the provider' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh corrections' })).toBeEnabled();
  });
});
