import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { ProviderProfileCorrectionsView } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { providerProfileCorrectionsKey } from '../../../lib/provider/provider-profile-corrections-api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { ProviderProfileCorrections } from './ProviderProfileCorrections';

const language = vi.hoisted(() => ({ lang: 'en' as 'en' | 'ar' }));
vi.mock('../../i18n/LanguageContext', () => ({ useLang: () => language }));
const OWN = '/v1/me/provider/profile-corrections';
let client: QueryClient;
let mock: MockAdapter;
let view: ProviderProfileCorrectionsView;

beforeEach(() => {
  language.lang = 'en';
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  mock = new MockAdapter(api);
  view = {
    providerProfileId: 'profile-1',
    revision: 'view-revision',
    canRequest: false,
    unavailableReason: 'PERMISSION_REQUIRED',
    historyTruncated: false,
    current: {
      displayName: 'Approved professional',
      headline: 'Original headline',
      bio: null,
      yearsOfExperience: 2,
      professionSince: null,
    },
    requests: [
      {
        id: 'correction-1',
        providerProfileId: 'profile-1',
        revision: 'row-revision',
        status: 'REQUESTED',
        fields: ['yearsOfExperience', 'professionSince'],
        reasonCode: 'EXPERIENCE_INCOMPLETE',
        providerMessage: 'Please confirm your experience.',
        previousValues: { yearsOfExperience: 2, professionSince: null },
        proposedValues: null,
        responseMessage: null,
        requestedAt: '2026-12-06T09:00:00.000Z',
        submittedAt: null,
        decidedAt: null,
        decisionReasonCode: null,
        decisionMessage: null,
        availableActions: ['submit'],
      },
    ],
  };
  mock.onGet(OWN).reply(() => [200, view]);
});
afterEach(() => {
  cleanup();
  client.clear();
  mock.restore();
});

function show() {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProviderProfileCorrections />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const button = () => screen.getByRole('button', { name: 'Submit correction for review' });

describe('provider responds to independent profile correction requests', () => {
  it('sends only requested fields and keeps approved details unchanged while awaiting review', async () => {
    mock.onPost(`${OWN}/correction-1/submit`).reply((config) => {
      const body = JSON.parse(config.data);
      view = {
        ...view,
        requests: [
          {
            ...view.requests[0],
            status: 'SUBMITTED',
            proposedValues: body.values,
            responseMessage: body.responseMessage,
            availableActions: [],
          },
        ],
      };
      return [200, { changed: true, view }];
    });
    show();
    await screen.findByLabelText('Years of experience');
    expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Years of experience'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Your reply to the administrator (optional)'), {
      target: { value: 'Eight years of practical work.' },
    });
    fireEvent.click(button());
    await screen.findByRole('heading', { name: 'Awaiting administrator review' });
    expect(
      screen.queryByRole('button', { name: 'Submit correction for review' }),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'My currently approved details' })).getByText('2'),
    ).toBeInTheDocument();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      expectedRevision: 'row-revision',
      idempotencyKey: expect.any(String),
      values: { yearsOfExperience: 8, professionSince: null },
      responseMessage: 'Eight years of practical work.',
    });
    expect(mock.history.patch).toHaveLength(0);
  });

  it('requires an experience value or start date before sending', async () => {
    show();
    fireEvent.change(await screen.findByLabelText('Years of experience'), {
      target: { value: '' },
    });
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter your years of experience or the date you started.',
    );
    expect(mock.history.post).toHaveLength(0);
  });

  it('reuses the command key after an uncertain network result and changes it when the payload changes', async () => {
    mock.onPost(`${OWN}/correction-1/submit`).networkError();
    show();
    await screen.findByLabelText('Years of experience');
    fireEvent.click(button());
    await screen.findByRole('alert');
    await waitFor(() => expect(button()).toBeEnabled());
    fireEvent.click(button());
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    await waitFor(() => expect(button()).toBeEnabled());
    const first = JSON.parse(mock.history.post[0].data);
    expect(JSON.parse(mock.history.post[1].data).idempotencyKey).toBe(first.idempotencyKey);
    fireEvent.change(screen.getByLabelText('Years of experience'), { target: { value: '7' } });
    fireEvent.click(button());
    await waitFor(() => expect(mock.history.post).toHaveLength(3));
    expect(JSON.parse(mock.history.post[2].data).idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('keeps entered values after a stale decision and reads the new state on explicit refresh', async () => {
    mock.onPost(`${OWN}/correction-1/submit`).reply(409, { error: { code: 'CONFLICT' } });
    show();
    fireEvent.change(await screen.findByLabelText('Years of experience'), {
      target: { value: '9' },
    });
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('This request changed');
    expect(screen.getByLabelText('Years of experience')).toHaveValue(9);
    expect(button()).toBeDisabled();
    view = {
      ...view,
      requests: [
        {
          ...view.requests[0],
          revision: 'closed',
          status: 'CANCELLED',
          availableActions: [],
          decisionMessage: 'No correction is needed.',
        },
      ],
    };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await screen.findByRole('heading', { name: 'Request cancelled' });
    expect(screen.queryByLabelText('Years of experience')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(1);
  });

  it('never offers an edit when the server withholds the submit action', async () => {
    view.requests[0].availableActions = [];
    show();
    await screen.findByText('Please confirm your experience.');
    expect(
      screen.queryByRole('button', { name: 'Submit correction for review' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('requires a new successful read after a conflict even when the revision remains current', async () => {
    mock.onPost(`${OWN}/correction-1/submit`).reply(409, { error: { code: 'CONFLICT' } });
    show();
    fireEvent.change(await screen.findByLabelText('Years of experience'), {
      target: { value: '9' },
    });
    fireEvent.click(button());
    await screen.findByRole('alert');
    expect(button()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await waitFor(() => expect(button()).toBeEnabled());
    expect(screen.getByLabelText('Years of experience')).toHaveValue(9);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(1);
  });

  it('invalidates cached profile details once when an approved correction is observed', async () => {
    const invalidations = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(providerQueryKeys.profile.get(), { profile: { displayName: 'Old name' } });
    show();
    await screen.findByLabelText('Years of experience');
    expect(client.getQueryState(providerQueryKeys.profile.get())?.isInvalidated).toBe(false);
    view = {
      ...view,
      current: { ...view.current, displayName: 'Updated name' },
      requests: [
        {
          ...view.requests[0],
          status: 'APPROVED',
          revision: 'approved-revision',
          availableActions: [],
        },
      ],
    };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await screen.findByRole('heading', { name: 'Correction approved' });
    await waitFor(() =>
      expect(client.getQueryState(providerQueryKeys.profile.get())?.isInvalidated).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await waitFor(() => expect(mock.history.get).toHaveLength(3));
    expect(
      invalidations.mock.calls.filter(
        ([options]) => options?.queryKey === providerQueryKeys.profile.root,
      ),
    ).toHaveLength(1);
  });

  it('removes stale cached editing controls when a fresh permission read fails', async () => {
    show();
    await screen.findByLabelText('Years of experience');
    mock.onGet(OWN).reply(403, { error: { code: 'FORBIDDEN' } });
    await act(async () => {
      await client.invalidateQueries({ queryKey: providerProfileCorrectionsKey });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'not available to your current account',
    );
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('shows the decision and unchanged approved profile after rejection', async () => {
    view.requests[0] = {
      ...view.requests[0],
      status: 'REJECTED',
      proposedValues: { yearsOfExperience: 9, professionSince: null },
      decisionMessage: 'Please verify the dates with your records.',
      availableActions: [],
    };
    show();
    await screen.findByRole('heading', { name: 'Correction rejected' });
    expect(
      screen.getByText('Please verify the dates with your records.', { exact: false }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'My currently approved details' })).getByText('2'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('provides Arabic labels and right-to-left layout without exposing reviewer-only actions', async () => {
    language.lang = 'ar';
    show();
    await screen.findByLabelText('سنوات الخبرة');
    expect(screen.getByRole('region', { name: 'طلبات تصحيح بياناتي' })).toHaveAttribute(
      'dir',
      'rtl',
    );
    expect(screen.getByRole('button', { name: 'إرسال التصحيح للمراجعة' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'العودة إلى ملفي' })).toHaveAttribute(
      'href',
      '/provider/profile',
    );
    expect(mock.history.post).toHaveLength(0);
  });
});
