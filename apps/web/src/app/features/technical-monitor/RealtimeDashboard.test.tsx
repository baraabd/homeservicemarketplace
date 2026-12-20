import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import {
  DEFAULT_REALTIME_POLICY,
  type RealtimeMonitorSnapshot,
} from '@homeservicemarketplace/contracts';
import { getRealtimePolicy, resetRealtimePolicy } from '../../../lib/realtime/policy';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import RealtimeDashboard from './RealtimeDashboard';

const authority = vi.hoisted(() => ({ id: 'ops', roles: ['technical'] }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: authority }) }));
const path = '/v1/technical/realtime';
let mock: MockAdapter;
let data: RealtimeMonitorSnapshot;
const reason = 'Adjust polling cadence';

beforeEach(() => {
  localStorage.setItem('hsm.lang', 'en');
  authority.roles = ['technical'];
  mock = new MockAdapter(api);
  const empty = { active: 0, disconnects: 0, reconnectAttempts: 0, httpRequests: 0 };
  data = {
    policy: { ...DEFAULT_REALTIME_POLICY, version: 5 },
    history: [
      {
        version: 5,
        changedAt: '2026-12-17T14:00:00Z',
        changedBy: 'tech-1',
        reason: 'Audit detail',
      },
    ],
    metrics: {
      sampledAt: '2026-12-17T14:00:00Z',
      scope: 'instance',
      instances: 1,
      windowSeconds: 300,
      status: 'ready',
      applications: {
        PROVIDER: { ...empty, active: 16, httpRequests: 145 },
        SEEKER: { ...empty, active: 7, httpRequests: 96 },
        ADMIN: empty,
        TECHNICAL: empty,
        UNKNOWN: empty,
      },
    },
  };
});

afterEach(() => {
  mock.restore();
  resetRealtimePolicy();
  localStorage.clear();
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>
        <RealtimeDashboard />
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

function section(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('technical realtime dashboard', () => {
  it('does not request metrics for an administrator without technical access', () => {
    authority.roles = ['admin'];
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('active technical role');
    expect(mock.history.get).toHaveLength(0);
  });

  it('sums traffic, preserves draft edits through refresh and commits the version once', async () => {
    mock.onGet(path).reply(() => [200, data]);
    mock.onPut(path + '/policy').reply((config) => {
      data = { ...data, policy: { ...JSON.parse(config.data).policy, version: 6 } };
      return [200, data.policy];
    });
    open();
    expect(await screen.findByText('Ready')).toBeVisible();
    expect(screen.getByText('241')).toBeVisible();
    expect(screen.getByText('23')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Events and polling'));
    fill('Polling interval', '90');
    const save = screen.getByRole('button', { name: 'Save and apply' });
    fill('Reason for change', '  abc  ');
    expect(save).toBeDisabled();
    fill('Reason for change', reason);
    data = { ...data, metrics: { ...data.metrics, status: 'disabled' } };
    section('Refresh metrics');
    expect(await screen.findByText('Disabled')).toBeVisible();
    expect(getRealtimePolicy()).toEqual(data.policy);
    expect(screen.getByLabelText('Polling interval')).toHaveValue(90);
    section('Notifications');
    fireEvent.click(screen.getByLabelText('Polling only'));
    section('Conversations');
    expect(screen.getByLabelText('Reply permission check interval')).toHaveValue(15);
    fill('Reply permission check interval', '26');
    expect(save).toBeDisabled();
    fill('Reply permission check interval', '20');
    fireEvent.click(screen.getByLabelText('Events and polling'));
    section('Provider permissions');
    fill('Permission check interval', '45');
    section('Session renewal');
    fill('Lead time before expiry', '30');
    section('Resynchronization');
    fireEvent.click(screen.getByLabelText('All active data'));
    section('Connection loss');
    fill('First fallback read', '25');
    fill('Maximum interval', '15');
    expect(save).toBeDisabled();
    expect(screen.getByText(/must cover/)).toBeVisible();
    fill('Maximum interval', '80');
    section('Background activity');
    fireEvent.click(screen.getByLabelText('Essential activity only'));
    fill('Resume delay', '45.5');
    expect(save).toBeDisabled();
    fill('Resume delay', '400');
    fireEvent.click(save);
    expect(await screen.findByText('Connection settings saved.')).toBeVisible();
    expect(mock.history.put).toHaveLength(1);
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      policy: {
        version: 5,
        jobs: { mode: 'hybrid', intervalSeconds: 90 },
        notifications: { ...DEFAULT_REALTIME_POLICY.notifications, mode: 'polling' },
        chat: { intervalSeconds: 20, mode: 'hybrid' },
        capabilities: { ...DEFAULT_REALTIME_POLICY.capabilities, intervalSeconds: 45 },
        session: { ...DEFAULT_REALTIME_POLICY.session, leadSeconds: 30 },
        resync: { ...DEFAULT_REALTIME_POLICY.resync, mode: 'all' },
        offline: { ...DEFAULT_REALTIME_POLICY.offline, initialSeconds: 25, maxSeconds: 80 },
        background: { mode: 'essential', resumeDelayMs: 400 },
      },
      reason,
    });
    expect(save).toBeDisabled();
    expect(screen.getByText('Version 6')).toBeVisible();
    expect(getRealtimePolicy().version).toBe(6);
  });

  it('pauses the monitor timer while hidden and fetches one fresh sample on return', async () => {
    mock.onGet(path).reply(200, data);
    vi.useFakeTimers();
    try {
      open();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(mock.history.get).toHaveLength(1);
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(mock.history.get).toHaveLength(2);
      focusManager.setFocused(false);
      await act(() => vi.advanceTimersByTimeAsync(90_000));
      expect(mock.history.get).toHaveLength(2);
      await act(async () => {
        focusManager.setFocused(true);
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(mock.history.get).toHaveLength(3);
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it('marks an old sample and blocks saving until refresh recovers', async () => {
    mock
      .onGet(path)
      .replyOnce(200, data)
      .onGet(path)
      .replyOnce(503, {})
      .onGet(path)
      .reply(200, data);
    open();
    fireEvent.click(await screen.findByLabelText('Polling only'));
    fill('Reason for change', reason);
    section('Refresh metrics');
    expect(await screen.findByRole('alert')).toHaveTextContent('last successful sample');
    const save = screen.getByRole('button', { name: 'Save and apply' });
    expect(save).toBeDisabled();
    section('Refresh metrics');
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByLabelText('Polling only')).toBeChecked();
  });

  it('stops editing on a stale version, requiring explicit discard before replacing the draft', async () => {
    mock.onGet(path).reply(() => [200, data]);
    mock.onPut(path + '/policy').reply(() => {
      data = { ...data, policy: { ...data.policy, version: 6 } };
      return [409, {}];
    });
    open();
    fireEvent.click(await screen.findByLabelText('Polling only'));
    fill('Reason for change', reason);
    section('Save and apply');
    expect(await screen.findByRole('alert')).toHaveTextContent('policy changed');
    expect(screen.getByLabelText('Polling only')).toBeChecked();
    const discard = screen.getByRole('button', { name: 'Discard draft and load latest' });
    await waitFor(() => expect(discard).toBeEnabled());
    fireEvent.click(discard);
    expect(screen.getByLabelText('On change')).toBeChecked();
    expect(await screen.findByLabelText('Reason for change')).toHaveValue('');
    expect(mock.history.put).toHaveLength(1);
  });

  it.each(['read', 'save'])('hides metrics, change log and editor on a %s denial', async (step) => {
    mock.onGet(path).replyOnce(200, data).onGet(path).reply(403, {});
    mock.onPut(path + '/policy').reply(403, {});
    open();
    expect(await screen.findByText('Ready')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Polling only'));
    fill('Reason for change', reason);
    section(step === 'read' ? 'Refresh metrics' : 'Save and apply');
    expect(await screen.findByRole('alert')).toHaveTextContent('active technical role');
    expect(screen.queryByText('Ready')).toBeNull();
    expect(screen.queryByText('Audit detail')).toBeNull();
    expect(screen.queryByLabelText('Reason for change')).toBeNull();
  });
});
