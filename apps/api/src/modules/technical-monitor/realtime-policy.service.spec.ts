import { ForbiddenException } from '@nestjs/common';
import { DEFAULT_REALTIME_POLICY } from '@homeservicemarketplace/contracts';
import { REALTIME_POLICY_KEY } from '../../infrastructure/persistence/settings/platform-setting.repository';
import { RealtimePolicyService } from './realtime-policy.service';

const actor = 'technical-1';
const reason = 'Adjust background scheduling';
const changed = {
  ...DEFAULT_REALTIME_POLICY,
  background: { mode: 'essential', resumeDelayMs: 200 },
};

function fixture() {
  const calls: string[] = [];
  const findFirst = jest.fn().mockResolvedValue({ id: actor });
  const tx = {
    $queryRaw: jest.fn(async () => calls.push('lock account')),
    $executeRaw: jest.fn(async () => calls.push('lock setting')),
    user: { findFirst },
  };
  const transactions = {
    run: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => {
      const result = await work(tx);
      calls.push('commit');
      return result;
    }),
  };
  const settings = {
    findByKey: jest.fn().mockResolvedValue(null),
    upsert: jest.fn(async () => calls.push('save')),
  };
  const history = {
    append: jest.fn(async () => calls.push('history')),
    listByKey: jest.fn().mockResolvedValue([]),
  };
  const audit = { record: jest.fn(async () => calls.push('audit')) };
  const gateway = { emitPolicy: jest.fn(() => calls.push('publish')) };
  const service = new RealtimePolicyService(
    settings as never,
    history as never,
    transactions as never,
    audit as never,
    gateway as never,
  );
  return { service, settings, findFirst, history, transactions, audit, gateway, calls, tx };
}

describe('technical realtime policy', () => {
  it('initializes without a database write and publishes only committed scheduling data', async () => {
    const { service, history, gateway, calls, tx } = fixture();
    await expect(service.read()).resolves.toEqual(DEFAULT_REALTIME_POLICY);
    expect(calls).toEqual([]);
    const policy = await service.update(actor, changed, reason);
    expect(policy).toEqual({ ...changed, version: 1 });
    expect(calls).toEqual([
      'lock account',
      'lock setting',
      'save',
      'history',
      'audit',
      'commit',
      'publish',
    ]);
    expect(history.append).toHaveBeenCalledWith(
      {
        key: REALTIME_POLICY_KEY,
        previousValue: DEFAULT_REALTIME_POLICY,
        newValue: policy,
        changedBy: actor,
        reason,
      },
      tx,
    );
    expect(gateway.emitPolicy).toHaveBeenCalledWith(policy);
    expect(JSON.stringify(gateway.emitPolicy.mock.calls)).not.toContain(actor);
  });

  it('records no-op intent without triggering a revision or invalidations', async () => {
    const { service, calls } = fixture();
    await expect(service.update(actor, { ...DEFAULT_REALTIME_POLICY }, reason)).resolves.toEqual(
      DEFAULT_REALTIME_POLICY,
    );
    expect(calls).toEqual(['lock account', 'lock setting', 'audit', 'commit']);
  });

  it('discards stale updates and refuses to replace malformed stored policy silently', async () => {
    const { service, settings, history, gateway } = fixture();
    settings.findByKey.mockResolvedValueOnce({ value: { ...changed, version: 2 } });
    await expect(service.update(actor, changed, reason)).rejects.toMatchObject({ status: 409 });
    settings.findByKey.mockResolvedValueOnce({ value: { ...changed, version: '2' } });
    await expect(service.update(actor, changed, reason)).rejects.toMatchObject({ status: 503 });
    expect(settings.upsert).not.toHaveBeenCalled();
    expect(history.append).not.toHaveBeenCalled();
    expect(gateway.emitPolicy).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...changed, version: 1.5 },
    { ...changed, socketUrl: 'other' },
    { ...changed, jobs: { mode: 'polling', intervalSeconds: 1 } },
    { ...changed, notifications: { mode: 'invalid', intervalSeconds: 120 } },
    { ...changed, chat: { ...changed.chat, intervalSeconds: '60' } },
    { ...changed, capabilities: { events: false, intervalSeconds: 0 } },
    { ...changed, session: { ...changed.session, tokenLifetime: 86400 } },
    { ...changed, resync: { mode: 'affected', debounceMs: 0 } },
    { ...changed, offline: { initialSeconds: 60, maxSeconds: 15, retrySeconds: 1 } },
    { ...changed, background: { mode: 'always', resumeDelayMs: 0 } },
  ])('refuses malformed scheduling controls before opening a transaction %#', async (input) => {
    const { service, transactions } = fixture();
    await expect(service.update(actor, input, reason)).rejects.toMatchObject({ status: 400 });
    expect(transactions.run).not.toHaveBeenCalled();
  });

  it('rechecks authority under the account lock, preventing post-revocation changes', async () => {
    const { service, findFirst, calls } = fixture();
    findFirst.mockResolvedValueOnce(null);
    await expect(service.update(actor, changed, reason)).rejects.toThrow(ForbiddenException);
    expect(calls).toEqual(['lock account', 'lock setting']);
  });

  it('does not publish uncommitted changes if writing the audit trail fails', async () => {
    const { service, audit, gateway } = fixture();
    audit.record.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(service.update(actor, changed, reason)).rejects.toThrow('audit unavailable');
    expect(gateway.emitPolicy).not.toHaveBeenCalled();
  });
});
