import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import type {
  AdminSupportSummaryResponse,
  AdminSupportTicketDetailView,
} from '@homeservicemarketplace/contracts';

import { api } from '../../../lib/api';
import { SupportSection } from '../../components/admin/SupportSection';
import { HelpSupportPage } from '../../components/profile/HelpSupportPage';
import { LanguageProvider } from '../../i18n/LanguageContext';

vi.mock('../../../lib/support/use-support-typing', () => ({
  useSupportTyping: () => ({ typing: false, connected: false, setTyping: () => {} }),
}));

const staff = { id: 'staff-1', displayName: 'Ada Support' };
const NO_ACTIONS = {
  canReply: false,
  canClaim: false,
  canRelease: false,
  canSetPending: false,
  canResume: false,
  canClose: false,
  canReopen: false,
  canRate: false,
};
const TICKET: AdminSupportTicketDetailView = {
  id: 'ticket-1',
  ticketNumber: 104,
  revision: 3,
  subject: 'Help with my account',
  status: 'OPEN',
  requester: {
    id: 'customer-1',
    firstName: 'Customer',
    lastName: 'One',
    email: 'customer@example.test',
  },
  createdAt: '2026-12-06T09:00:00Z',
  updatedAt: '2026-12-06T09:00:00Z',
  closedAt: null,
  lastMessageAt: '2026-12-06T09:00:00Z',
  assignedTo: null,
  currentResolution: null,
  resolutions: [],
  queue: {
    position: 2,
    estimatedWaitMinutes: 10,
    estimated: true,
    serviceMinutes: 10,
    availableAgents: 1,
    calculatedAt: '2026-12-06T09:00:00Z',
  },
  messages: [
    { id: 'm1', authorRole: 'REQUESTER', body: 'Please help', createdAt: '2026-12-06T09:00:00Z' },
  ],
  actions: { ...NO_ACTIONS, canClaim: true },
};
const SUMMARY: AdminSupportSummaryResponse = {
  canRespond: true,
  estimatedServiceMinutes: 10,
  counts: { open: 4, inProgress: 1, pending: 2, resolved: 9, unclosed: 7 },
  byAssignee: [{ user: staff, open: 0, inProgress: 1, pending: 2, resolved: 9 }],
  myAvailability: {
    available: false,
    effectiveAvailable: false,
    activeTicketId: null,
    lastSeenAt: null,
  },
};

let mock: MockAdapter;
let ticket: AdminSupportTicketDetailView;
let summary: AdminSupportSummaryResponse;
beforeEach(() => {
  ticket = structuredClone(TICKET);
  summary = structuredClone(SUMMARY);
  localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  mock.onGet('/v1/admin/support/tickets/summary').reply(() => [200, summary]);
  mock
    .onGet('/v1/admin/support/tickets')
    .reply(() => [200, { items: [ticket], nextCursor: null, counts: summary.counts }]);
  mock.onGet('/v1/admin/support/tickets/ticket-1').reply(() => [200, ticket]);
  mock
    .onGet('/v1/me/support/tickets')
    .reply(() => [
      200,
      { items: [ticket], nextCursor: null, counts: { ...summary.counts, unclosed: 1 } },
    ]);
  mock.onGet('/v1/me/support/tickets/ticket-1').reply(() => [200, ticket]);
});
afterEach(() => {
  mock.restore();
  vi.restoreAllMocks();
  localStorage.removeItem('hsm.lang');
});

function renderDesk(admin = true, initialSearch = '') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      <LanguageProvider>
        {admin ? (
          <SupportSection lang="en" initialSearch={initialSearch} />
        ) : (
          <HelpSupportPage initialTicketId="ticket-1" experience="provider" onBack={() => {}} />
        )}
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

describe('Support desk workflow', () => {
  it('resumes the selected ticket without claiming it or sending a message', async () => {
    renderDesk(true, '?ticket=ticket-1&status=OPEN');
    expect(await screen.findByText('Please help')).toBeVisible();
    expect(screen.getByRole('combobox')).toHaveValue('OPEN');
    expect(mock.history.post).toHaveLength(0);
  });

  it('invites a requester once without creating a case or submitting a booking on their behalf', async () => {
    ticket = {
      ...ticket,
      status: 'IN_PROGRESS',
      assignedTo: staff,
      actions: { ...NO_ACTIONS, canInviteDispute: true },
    };
    mock.onPost('/v1/admin/support/tickets/ticket-1/escalate').reply(() => {
      ticket = { ...ticket, revision: 4, escalation: { status: 'INVITED' }, actions: NO_ACTIONS };
      return [200, ticket];
    });
    const desk = renderDesk(true, '?ticket=ticket-1');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Invite requester to open a dispute' }),
    );
    await screen.findByText(/Invitation sent/);
    expect(screen.queryByRole('button', { name: 'Invite requester to open a dispute' })).toBeNull();
    expect(mock.history.post).toHaveLength(1);
    expect(JSON.parse(mock.history.post[0]!.data as string)).toEqual({ expectedRevision: 3 });
    desk.unmount();
    renderDesk(false);
    expect(
      await screen.findByRole('link', { name: 'Choose a booking to escalate this ticket' }),
    ).toHaveAttribute('href', '/disputes/new?ticket=ticket-1');
    expect(mock.history.post).toHaveLength(1);
  });

  it('does not expose a case link when only support access is available', async () => {
    ticket = { ...ticket, escalation: { status: 'LINKED' } };
    renderDesk(true, '?ticket=ticket-1');
    await screen.findByText('Ticket linked to a dispute.');
    expect(screen.queryByRole('link', { name: 'Open linked dispute' })).toBeNull();
    expect(mock.history.get.every(({ url }) => !url?.includes('dispute'))).toBe(true);
  });

  it('ignores malformed dashboard ticket and filter values', async () => {
    renderDesk(true, '?ticket=../summary&status=ALLX');
    await screen.findByTestId('admin-support-ticket-ticket-1');
    expect(screen.getByRole('combobox')).toHaveValue('ALL');
    expect(mock.history.get.every((request) => !request.url?.includes('..'))).toBe(true);
    expect(screen.queryByText('Please help')).toBeNull();
  });

  it('uses whole-inbox counts, names the assignee, and follows claim, message and resolution decisions', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    let claim: unknown;
    let close: unknown;
    mock.onPost('/v1/admin/support/tickets/ticket-1/claim').reply((config) => {
      claim = JSON.parse(config.data as string);
      ticket = {
        ...ticket,
        revision: 4,
        status: 'IN_PROGRESS',
        assignedTo: staff,
        queue: { ...ticket.queue, position: null, estimatedWaitMinutes: null },
        actions: {
          ...NO_ACTIONS,
          canReply: true,
          canClose: true,
          canSetPending: true,
          canRelease: true,
        },
      };
      return [200, ticket];
    });
    mock.onPost('/v1/admin/support/tickets/ticket-1/messages').reply((config) => {
      const body = JSON.parse(config.data as string) as { body: string };
      const message = {
        id: 'm2',
        authorRole: 'SUPPORT' as const,
        body: body.body,
        createdAt: '2026-12-06T09:01:00Z',
      };
      ticket = {
        ...ticket,
        revision: ticket.revision + 1,
        messages: [...ticket.messages, message],
      };
      return [201, { message, replayed: false }];
    });
    mock.onPost('/v1/admin/support/tickets/ticket-1/close').reply((config) => {
      close = JSON.parse(config.data as string);
      const resolution = {
        id: 'resolution-1',
        resolvedAt: '2026-12-06T09:02:00Z',
        resolvedBy: staff,
        summary: 'The account setting is corrected.',
        rating: null,
      };
      ticket = {
        ...ticket,
        revision: 6,
        status: 'CLOSED',
        closedAt: resolution.resolvedAt,
        actions: { ...NO_ACTIONS, canReopen: true },
        currentResolution: resolution,
        resolutions: [resolution],
      };
      summary = { ...summary, counts: { ...summary.counts, unclosed: 6, resolved: 10 } };
      return [200, ticket];
    });
    renderDesk();
    expect(await screen.findByTestId('support-stat-unclosed')).toHaveTextContent('7');
    expect(screen.getAllByTestId(/^admin-support-ticket-/)).toHaveLength(1);
    fireEvent.click(screen.getByTestId('admin-support-ticket-ticket-1'));
    expect(await screen.findByTestId('support-ticket-number')).toHaveTextContent('#104');
    expect(screen.getByTestId('support-queue')).toHaveTextContent('about 10 minutes');
    fireEvent.click(screen.getByRole('button', { name: 'Claim ticket' }));
    const composer = await screen.findByRole('textbox', { name: 'Support reply' });
    expect(claim).toEqual({ expectedRevision: 3 });
    expect(screen.getByTestId('support-assignee')).toHaveTextContent('Ada Support');
    fireEvent.change(composer, { target: { value: 'I am checking it now.' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(await screen.findByText('I am checking it now.')).toBeInTheDocument();
    expect(composer).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: 'Resolve and close' }));
    expect(screen.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Resolution for the requester'), {
      target: { value: 'The account setting is corrected.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm', exact: true }));
    expect(await screen.findByTestId('support-resolution-resolution-1')).toHaveTextContent(
      'Ada Support',
    );
    expect(close).toEqual({
      expectedRevision: 5,
      resolutionSummary: 'The account setting is corrected.',
    });
    expect(screen.queryByRole('textbox', { name: 'Support reply' })).toBeNull();
    await waitFor(() => expect(screen.getByTestId('support-stat-unclosed')).toHaveTextContent('6'));
  });

  it('offers the owner a closure-specific rating and renders the saved result', async () => {
    const resolution = {
      id: 'resolution-1',
      resolvedAt: '2026-12-06T09:02:00Z',
      resolvedBy: staff,
      summary: 'Account corrected.',
      rating: null,
    };
    ticket = {
      ...ticket,
      status: 'CLOSED',
      currentResolution: resolution,
      resolutions: [resolution],
      actions: { ...NO_ACTIONS, canRate: true },
    };
    let submitted: unknown;
    mock.onPost('/v1/me/support/tickets/ticket-1/rating').reply((config) => {
      submitted = JSON.parse(config.data as string);
      const rated = {
        ...resolution,
        rating: { score: 5, comment: 'Clear and helpful.', createdAt: '2026-12-06T09:03:00Z' },
      };
      ticket = { ...ticket, currentResolution: rated, resolutions: [rated], actions: NO_ACTIONS };
      return [200, ticket];
    });
    renderDesk(false);
    expect(await screen.findByTestId('support-rating-form')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Later', exact: true }));
    expect(screen.queryByTestId('support-rating-form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rate the resolution' }));
    fireEvent.click(screen.getByRole('radio', { name: '5 out of 5' }));
    fireEvent.change(screen.getByLabelText('Your feedback (optional)'), {
      target: { value: 'Clear and helpful.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit rating' }));
    expect(await screen.findByTestId('support-saved-rating')).toHaveTextContent('5 out of 5');
    expect(submitted).toEqual({
      resolutionId: 'resolution-1',
      score: 5,
      comment: 'Clear and helpful.',
    });
    expect(screen.queryByTestId('support-rating-form')).toBeNull();
  });

  it.each([false, true])(
    'protects the %s admin composer draft until the pending send finishes',
    async (admin) => {
      ticket = {
        ...ticket,
        ...(admin ? { status: 'IN_PROGRESS' as const, assignedTo: staff } : {}),
        actions: { ...NO_ACTIONS, canReply: true },
      };
      const text = 'Keep this submitted message until the server confirms it.';
      const message = {
        id: 'm2',
        authorRole: admin ? ('SUPPORT' as const) : ('REQUESTER' as const),
        body: text,
        createdAt: '2026-12-06T09:01:00Z',
      };
      let accept:
        | ((value: [number, { message: typeof message; replayed: boolean }]) => void)
        | undefined;
      const path = `/v1/${admin ? 'admin' : 'me'}/support/tickets/ticket-1/messages`;
      mock.onPost(path).reply(
        () =>
          new Promise((resolve) => {
            accept = resolve;
          }),
      );
      renderDesk(admin);
      if (admin) fireEvent.click(await screen.findByTestId('admin-support-ticket-ticket-1'));
      const composer = await screen.findByRole('textbox', {
        name: admin ? 'Support reply' : 'Describe the problem or question',
      });
      fireEvent.change(composer, { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true }));
      await waitFor(() => expect(accept).toBeDefined());
      expect(composer).toBeDisabled();
      expect(composer).toHaveValue(text);
      ticket = {
        ...ticket,
        revision: ticket.revision + 1,
        messages: [...ticket.messages, message],
      };
      await act(async () => {
        accept!([201, { message, replayed: false }]);
      });
      expect(await screen.findByTestId('support-message-m2')).toHaveTextContent(text);
      await waitFor(() => expect(composer).toBeEnabled());
      expect(composer).toHaveValue('');
      fireEvent.change(composer, { target: { value: 'The next draft is separate.' } });
      expect(composer).toHaveValue('The next draft is separate.');
    },
  );

  it('does not present response or assignment controls to a read-only operator', async () => {
    summary = { ...summary, canRespond: false };
    ticket = { ...ticket, actions: NO_ACTIONS };
    renderDesk();
    fireEvent.click(await screen.findByTestId('admin-support-ticket-ticket-1'));
    await screen.findByText('Please help');
    expect(screen.queryByRole('checkbox', { name: 'Available for tickets' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Claim ticket' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resolve and close' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Support reply' })).toBeNull();
  });

  it('requires an explicit claim or resume before exposing the operator composer', async () => {
    // REST still permits implicit claim for older clients. The new desk starts
    // the assigned conversation first so typing and queue capacity agree.
    ticket = { ...ticket, actions: { ...NO_ACTIONS, canClaim: true, canReply: true } };
    const active = () => {
      ticket = {
        ...ticket,
        revision: ticket.revision + 1,
        status: 'IN_PROGRESS',
        assignedTo: staff,
        actions: { ...NO_ACTIONS, canReply: true, canSetPending: true },
      };
      return [200, ticket] as [number, AdminSupportTicketDetailView];
    };
    mock.onPost('/v1/admin/support/tickets/ticket-1/claim').reply(active);
    mock.onPost('/v1/admin/support/tickets/ticket-1/resume').reply(active);
    mock.onPost('/v1/admin/support/tickets/ticket-1/pending').reply(() => {
      ticket = {
        ...ticket,
        revision: ticket.revision + 1,
        status: 'PENDING',
        actions: { ...NO_ACTIONS, canReply: true, canResume: true },
      };
      return [200, ticket];
    });
    renderDesk();
    fireEvent.click(await screen.findByTestId('admin-support-ticket-ticket-1'));
    await screen.findByText('Claim this ticket to start the conversation with the requester.');
    expect(screen.queryByRole('textbox', { name: 'Support reply' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Claim ticket' }));
    expect(await screen.findByRole('textbox', { name: 'Support reply' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark pending' }));
    await screen.findByText('Resume work to continue the conversation.');
    expect(screen.queryByRole('textbox', { name: 'Support reply' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resume work' }));
    expect(await screen.findByRole('textbox', { name: 'Support reply' })).toBeEnabled();
  });

  it.each(['IN_PROGRESS', 'PENDING'] as const)(
    'recovers an unassigned %s ticket by claiming it before replying',
    async (status) => {
      // Deleting an operator nulls the assignee FK without erasing the ticket
      // state. Recovery must not require a fictitious close/reopen cycle.
      ticket = {
        ...ticket,
        status,
        assignedTo: null,
        actions: { ...NO_ACTIONS, canClaim: true, canReply: true, canClose: true },
      };
      mock.onPost('/v1/admin/support/tickets/ticket-1/claim').reply(() => {
        ticket = {
          ...ticket,
          revision: ticket.revision + 1,
          status: 'IN_PROGRESS',
          assignedTo: staff,
          actions: { ...NO_ACTIONS, canReply: true, canSetPending: true, canClose: true },
        };
        return [200, ticket];
      });
      renderDesk();
      fireEvent.click(await screen.findByTestId('admin-support-ticket-ticket-1'));
      const claim = await screen.findByRole('button', { name: 'Claim ticket' });
      expect(screen.getByTestId('support-assignee')).toHaveTextContent('Not assigned yet');
      expect(screen.queryByRole('textbox', { name: 'Support reply' })).toBeNull();
      fireEvent.click(claim);
      expect(await screen.findByRole('textbox', { name: 'Support reply' })).toBeEnabled();
      expect(screen.getByTestId('support-assignee')).toHaveTextContent('Ada Support');
      expect(screen.getByTestId('support-ticket-status')).toHaveTextContent('In progress');
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0].url).toBe('/v1/admin/support/tickets/ticket-1/claim');
      expect(JSON.parse(mock.history.post[0].data as string)).toEqual({ expectedRevision: 3 });
    },
  );

  it('does not turn a missing queue estimate into zero minutes', async () => {
    ticket = {
      ...ticket,
      queue: { ...ticket.queue, availableAgents: 0, estimatedWaitMinutes: null },
      actions: { ...NO_ACTIONS, canReply: true },
    };
    renderDesk(false);
    expect(await screen.findByTestId('support-queue')).toHaveTextContent(
      'No support agent is currently available',
    );
    expect(screen.getByTestId('support-queue')).not.toHaveTextContent('about 0 minutes');
    expect(screen.getByRole('textbox')).toBeEnabled();
  });

  it('loads the next inbox page without replacing the exact whole-inbox count', async () => {
    mock.onGet('/v1/admin/support/tickets').reply((config) => {
      const next = config.params?.cursor === 'next-page';
      return [
        200,
        {
          items: [next ? { ...ticket, id: 'ticket-2', ticketNumber: 105 } : ticket],
          nextCursor: next ? null : 'next-page',
          counts: summary.counts,
        },
      ];
    });
    renderDesk();
    expect(await screen.findByTestId('support-stat-unclosed')).toHaveTextContent('7');
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByTestId('admin-support-ticket-ticket-2')).toHaveTextContent('#105');
    expect(screen.getAllByTestId(/^admin-support-ticket-/)).toHaveLength(2);
    expect(screen.getByTestId('support-stat-unclosed')).toHaveTextContent('7');
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(mock.history.get.some((request) => request.params?.cursor === 'next-page')).toBe(true);
  });

  it('advertises availability only after opting in and pauses heartbeats when the desk is hidden', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    mock.onPost('/v1/admin/support/tickets/availability').reply((config) => {
      const { available } = JSON.parse(config.data as string) as { available: boolean };
      summary = {
        ...summary,
        myAvailability: {
          ...summary.myAvailability,
          available,
          effectiveAvailable: available,
          lastSeenAt: new Date().toISOString(),
        },
      };
      return [200, summary.myAvailability];
    });
    const desk = renderDesk();
    const toggle = await screen.findByRole('checkbox', { name: 'Available for tickets' });
    expect(toggle).not.toBeChecked();
    expect(mock.history.post).toHaveLength(0);
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(toggle);
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(toggle).toBeChecked();
      expect(toggle).toBeEnabled();
      expect(mock.history.post).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      expect(mock.history.post).toHaveLength(2);
      visibility.mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      expect(mock.history.post).toHaveLength(2);
      visibility.mockReturnValue('visible');
      await act(async () => {
        fireEvent(document, new Event('visibilitychange'));
      });
      expect(mock.history.post).toHaveLength(3);
      desk.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(mock.history.post).toHaveLength(3);
    } finally {
      desk.unmount();
      vi.useRealTimers();
    }
  });
});
