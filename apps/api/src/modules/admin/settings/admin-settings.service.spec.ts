import { IDENTITY_SCAN_MODE_KEY } from '../../provider/verification/media/identity-scan-mode';
import { REALTIME_POLICY_KEY } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import type { AuthChannelService } from '../../../infrastructure/auth-channel/auth-channel.service';
import type {
  PlatformSettingRepository,
  PlatformSettingRow,
} from '../../../infrastructure/persistence/settings/platform-setting.repository';
import type {
  PlatformSettingHistoryRepository,
  PlatformSettingHistoryRow,
} from '../../../infrastructure/persistence/settings/platform-setting-history.repository';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { AdminAuditService } from '../admin-audit.service';
import { AdminSettingsService } from './admin-settings.service';

// K06: every write re-reads live admin membership inside its transaction.
// Tests that are not about authority see a current administrator.
let liveAdminMembership: { roleId: string } | null = { roleId: 'admin-role' };
const membershipLookup = jest.fn(() => Promise.resolve(liveAdminMembership));

const tx: TransactionRunner = {
  // R17-D: writers of one key are serialised with a transaction advisory lock.
  run: <T>(fn: (t: never) => Promise<T>) =>
    fn({ $executeRaw: jest.fn(), userRole: { findFirst: membershipLookup } } as never),
} as unknown as TransactionRunner;

beforeEach(() => {
  liveAdminMembership = { roleId: 'admin-role' };
  membershipLookup.mockClear();
});

function makeRow(over: Partial<PlatformSettingRow> = {}): PlatformSettingRow {
  return {
    key: 'platform_fee_bps',
    value: 1500 as unknown as PlatformSettingRow['value'],
    updatedAt: new Date('2026-05-02T00:00:00Z'),
    updatedBy: 'admin-1',
    ...over,
  };
}

interface Mocks {
  settings: PlatformSettingRepository;
  history: PlatformSettingHistoryRepository;
  audit: AdminAuditService;
}

function makeMocks(initialRows: PlatformSettingRow[] = []): Mocks {
  let rows = [...initialRows];
  const historyRows: PlatformSettingHistoryRow[] = [];
  return {
    settings: {
      list: jest.fn().mockImplementation(() => Promise.resolve(rows)),
      findByKey: jest.fn().mockImplementation((key: string) => {
        return Promise.resolve(rows.find((r) => r.key === key) ?? null);
      }),
      upsert: jest
        .fn()
        .mockImplementation((input: { key: string; value: unknown; updatedBy: string }) => {
          const next: PlatformSettingRow = {
            key: input.key,
            value: input.value as PlatformSettingRow['value'],
            updatedAt: new Date(),
            updatedBy: input.updatedBy,
          };
          rows = rows.filter((r) => r.key !== input.key).concat(next);
          return Promise.resolve(next);
        }),
      delete: jest.fn().mockImplementation((key: string) => {
        const removed = rows.find((r) => r.key === key);
        rows = rows.filter((r) => r.key !== key);
        return Promise.resolve(removed ?? null);
      }),
    } as unknown as PlatformSettingRepository,
    // Sprint 8 — the append-only trail. Recorded here so the tests can assert
    // WHAT was written to it, not merely that a write happened.
    history: {
      append: jest.fn().mockImplementation((input: Partial<PlatformSettingHistoryRow>) => {
        // Mirrors what the real repository stores: the caller supplies the
        // change, the database supplies the identity and the clock. Newest
        // first, so unshift.
        const row = {
          id: `hist-${historyRows.length + 1}`,
          changedAt: new Date(`2026-08-24T00:0${historyRows.length}:00Z`),
          reason: null,
          ...input,
        } as PlatformSettingHistoryRow;
        historyRows.unshift(row);
        return Promise.resolve(row);
      }),
      listByKey: jest
        .fn()
        .mockImplementation((args: { key: string; take: number }) =>
          Promise.resolve(historyRows.filter((r) => r.key === args.key).slice(0, args.take)),
        ),
    } as unknown as PlatformSettingHistoryRepository,
    audit: { record: jest.fn().mockResolvedValue(undefined) } as unknown as AdminAuditService,
  };
}

function makeService(m: Mocks): AdminSettingsService {
  return new AdminSettingsService(m.settings, m.history, m.audit, tx, {
    assertSelectable: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuthChannelService);
}

describe('AdminSettingsService.getBulk', () => {
  it('returns defaults for every whitelisted key when the table is empty', async () => {
    const m = makeMocks([]);
    const out = await makeService(m).getBulk();
    expect(out.values['auth.otpChannel']).toBe('both');
    expect(out.defaults['auth.otpChannel']).toBe('both');
    expect(out.schema.find((field) => field.key === 'auth.otpChannel')).toMatchObject({
      default: 'both',
      options: ['whatsapp', 'email', 'both'],
      inEffect: true,
    });
    expect(out.values.platform_fee_bps).toBe(1000);
    expect(out.values.default_currency).toBe('SYP');
    expect(out.values.support_email).toMatch(/@/);
    expect(out.values.feature_show_hourly_rate).toBe(false);
    expect(out.lastUpdatedAt).toBeNull();
  });

  it('shows SYP even with a retired currency preference and preserves the original record', async () => {
    const m = makeMocks([makeRow({ key: 'default_currency', value: 'USD' })]);
    const service = makeService(m);
    const out = await service.getBulk();
    expect(out.values.default_currency).toBe('SYP');
    expect(out.defaults.default_currency).toBe('SYP');
    expect(out.schema.find((field) => field.key === 'default_currency')).toMatchObject({
      default: 'SYP',
      inEffect: false,
    });
    expect((await service.detail('default_currency')).value).toBe('USD');
    expect(m.settings.upsert).not.toHaveBeenCalled();
  });

  it('overlays persisted rows on top of defaults', async () => {
    const m = makeMocks([
      makeRow({ key: 'platform_fee_bps', value: 500 }),
      makeRow({ key: 'auth.otpChannel', value: 'email' }),
    ]);
    const out = await makeService(m).getBulk();
    expect(out.values['auth.otpChannel']).toBe('email');
    expect(out.defaults['auth.otpChannel']).toBe('both');
    expect(out.values.platform_fee_bps).toBe(500);
    expect(out.values.default_currency).toBe('SYP'); // still default
    expect(out.lastUpdatedAt).toBe('2026-05-02T00:00:00.000Z');
  });

  it('does not surface keys outside the whitelist', async () => {
    const m = makeMocks([
      makeRow({ key: 'platform_fee_bps', value: 500 }),
      makeRow({ key: 'secret_internal_key', value: 'leak' }),
    ]);
    const out = await makeService(m).getBulk();
    expect(out.values.secret_internal_key).toBeUndefined();
    expect(out.values.platform_fee_bps).toBe(500);
  });
});

describe('startup splash duration', () => {
  const key = 'app.splashDurationSeconds';

  it('exposes an editable integer and tracks changes through the normal settings history', async () => {
    const m = makeMocks();
    const service = makeService(m);
    const initial = await service.getBulk();
    expect(initial.values[key]).toBe(3);
    expect(initial.schema.find((field) => field.key === key)).toMatchObject({
      type: 'integer',
      default: 3,
      min: 0,
      max: 10,
      inEffect: true,
    });

    for (const value of [0, 10]) {
      const saved = await service.updateBulk('admin-1', { [key]: value });
      expect(saved.values[key]).toBe(value);
      expect(saved.changedKeys).toEqual([key]);
    }
    expect(m.history.append).toHaveBeenLastCalledWith(
      expect.objectContaining({ key, previousValue: 0, newValue: 10, changedBy: 'admin-1' }),
      expect.anything(),
    );
    expect(m.audit.record).toHaveBeenCalledTimes(2);
    await service.remove('admin-1', key);
    expect((await service.getBulk()).values[key]).toBe(3);
  });

  it.each([-1, 11, 0.1, '4', null, false])(
    'rejects %j on both write paths without storing a fallback',
    async (value) => {
      const m = makeMocks();
      const service = makeService(m);
      const error = { status: 400, code: 'VALIDATION_ERROR' };
      await expect(service.updateBulk('admin-1', { [key]: value })).rejects.toMatchObject(error);
      await expect(service.upsert('admin-1', key, value)).rejects.toMatchObject(error);
      expect(m.settings.upsert).not.toHaveBeenCalled();
      expect(m.history.append).not.toHaveBeenCalled();
    },
  );
});

describe('AdminSettingsService — live admin standing (K06)', () => {
  it.each([
    [
      'bulk',
      (s: AdminSettingsService) =>
        s.updateBulk('admin-1', { provider_onboarding_max_service_areas: 5 }),
    ],
    [
      'keyed',
      (s: AdminSettingsService) => s.upsert('admin-1', 'provider_onboarding_max_service_areas', 5),
    ],
    [
      'delete',
      (s: AdminSettingsService) => s.remove('admin-1', 'provider_onboarding_max_service_areas'),
    ],
  ])(
    'refuses a %s write without a live admin membership and writes nothing',
    async (_name, write) => {
      liveAdminMembership = null;
      const m = makeMocks([makeRow({ key: 'provider_onboarding_max_service_areas', value: 20 })]);
      await expect(write(makeService(m))).rejects.toMatchObject({ status: 403 });
      expect(membershipLookup).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'admin-1',
            role: { name: 'admin', deletedAt: null },
            user: { deletedAt: null, status: 'ACTIVE', isActive: true },
          }),
        }),
      );
      expect(m.settings.upsert).not.toHaveBeenCalled();
      expect(m.settings.delete).not.toHaveBeenCalled();
      expect(m.history.append).not.toHaveBeenCalled();
      expect(m.audit.record).not.toHaveBeenCalled();
    },
  );
});

describe('AdminSettingsService.updateBulk', () => {
  it('persists a valid integer + writes audit row + emits changedKeys', async () => {
    const m = makeMocks([]);
    const out = await makeService(m).updateBulk('admin-1', {
      verification_policy_max_documents: 12,
    });
    expect(out.changedKeys).toEqual(['verification_policy_max_documents']);
    expect(out.values.verification_policy_max_documents).toBe(12);
    expect(m.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        adminUserId: 'admin-1',
        type: 'ADMIN_SETTING_UPDATED',
        metadata: expect.objectContaining({
          key: 'verification_policy_max_documents',
          previousValue: null,
          newValue: 12,
          source: 'bulk',
          changed: true,
        }),
      }),
      expect.anything(),
    );
  });

  it('rejects an unknown setting key at 400', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', { JWT_SECRET: 'pwned' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('rejects out-of-range integer (above its max of 20)', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', { verification_policy_max_documents: 21 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects negative integer (below its min of 1)', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', { verification_policy_max_documents: 0 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects non-integer for an integer field', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', { verification_policy_max_documents: 10.5 }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      makeService(m).updateBulk('admin-1', {
        verification_policy_max_documents: 'not a number' as unknown as number,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('R17-D refuses settings no product code reads, even with a valid value', async () => {
    const m = makeMocks([]);
    for (const values of [
      { platform_fee_bps: 1200 },
      { default_currency: 'EUR' },
      { support_email: 'help@example.com' },
      { feature_show_hourly_rate: true },
    ])
      await expect(makeService(m).updateBulk('admin-1', values)).rejects.toMatchObject({
        status: 400,
      });
    expect(m.settings.upsert).not.toHaveBeenCalled();
  });

  it('R17-D reports which settings are in effect', async () => {
    const out = await makeService(makeMocks([])).getBulk();
    const inEffect = Object.fromEntries(out.schema.map((f) => [f.key, f.inEffect]));
    expect(inEffect.platform_fee_bps).toBe(false);
    expect(inEffect.verification_policy_max_documents).toBe(true);
  });

  it('rejects non-boolean for a boolean field', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', {
        marketplace_preview_enabled: 'true' as unknown as boolean,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects an empty body at 400', async () => {
    const m = makeMocks([]);
    await expect(makeService(m).updateBulk('admin-1', {})).rejects.toMatchObject({
      status: 400,
    });
  });

  it('skips the DB write when value is unchanged (idempotent), still audits', async () => {
    const m = makeMocks([makeRow({ key: 'verification_policy_max_documents', value: 15 })]);
    const out = await makeService(m).updateBulk('admin-1', {
      verification_policy_max_documents: 15,
    });
    expect(out.changedKeys).toEqual([]);
    expect(m.settings.upsert).not.toHaveBeenCalled();
    expect(m.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ changed: false }),
      }),
      expect.anything(),
    );
  });

  it('handles a multi-key bulk update transactionally', async () => {
    const m = makeMocks([]);
    const out = await makeService(m).updateBulk('admin-1', {
      verification_policy_max_documents: 7,
      marketplace_preview_enabled: true,
      provider_consent_policy_version: 'v2',
    });
    expect(out.changedKeys.sort()).toEqual([
      'marketplace_preview_enabled',
      'provider_consent_policy_version',
      'verification_policy_max_documents',
    ]);
    expect(m.audit.record).toHaveBeenCalledTimes(3);
  });

  it('rejects-the-whole-batch when any value is invalid (atomicity)', async () => {
    const m = makeMocks([]);
    await expect(
      makeService(m).updateBulk('admin-1', {
        verification_policy_max_documents: 7,
        provider_onboarding_max_service_areas: 0,
      }),
    ).rejects.toMatchObject({ status: 400 });
    // No upsert should have run because validation aborted before
    // the transaction body executed.
    expect(m.settings.upsert).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sprint 8 — the append-only change trail.
//
// The current-value row cannot answer "what was this threshold when that
// decision was made?", because it is overwritten by the next write — and the
// next write is usually the one someone is disputing.
// ─────────────────────────────────────────────────────────────────────────────
describe('AdminSettingsService — setting history', () => {
  it('records the before and after of a change', async () => {
    const m = makeMocks([makeRow({ key: 'verification_policy_max_documents', value: 10 })]);
    await makeService(m).updateBulk('admin-9', { verification_policy_max_documents: 7 });

    expect(m.history.append).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'verification_policy_max_documents',
        previousValue: 10,
        newValue: 7,
        changedBy: 'admin-9',
      }),
      expect.anything(),
    );
  });

  it('records null as the previous value for a key that had no row', async () => {
    // Not "0", not the schema default. The distinction between "was unset" and
    // "was explicitly the default" is the whole point of keeping a trail.
    const m = makeMocks([]);
    await makeService(m).updateBulk('admin-9', { verification_policy_max_documents: 7 });

    expect(m.history.append).toHaveBeenCalledWith(
      expect.objectContaining({ previousValue: null, newValue: 7 }),
      expect.anything(),
    );
  });

  it('does NOT record a same-value write', async () => {
    // An idempotent write still gets an audit row — the operator's intent is
    // worth recording — but not a history row. A history of non-changes buries
    // the changes it exists to surface.
    const m = makeMocks([makeRow({ key: 'verification_policy_max_documents', value: 10 })]);
    await makeService(m).updateBulk('admin-9', { verification_policy_max_documents: 10 });

    expect(m.history.append).not.toHaveBeenCalled();
    expect(m.audit.record).toHaveBeenCalled();
  });

  it('writes the trail entry inside the SAME transaction as the value', async () => {
    // A history that commits separately from the value it describes grows
    // holes exactly where someone had a reason to want one.
    const m = makeMocks([]);
    await makeService(m).updateBulk('admin-9', { verification_policy_max_documents: 7 });

    const settingTx = (m.settings.upsert as jest.Mock).mock.calls[0][1];
    const historyTx = (m.history.append as jest.Mock).mock.calls[0][1];
    expect(historyTx).toBe(settingTx);
  });

  it('records a deletion as a change to null', async () => {
    // Deleting the row reverts the read path to the schema default, so the
    // trail says so rather than going silent at the moment of a real change.
    const m = makeMocks([makeRow({ key: 'verification_policy_max_documents', value: 10 })]);
    await makeService(m).remove('admin-9', 'verification_policy_max_documents');

    expect(m.history.append).toHaveBeenCalledWith(
      expect.objectContaining({ previousValue: 10, newValue: null, reason: 'deleted' }),
      expect.anything(),
    );
  });

  it('reads a key history newest-first and reports no next page when exhausted', async () => {
    const m = makeMocks([]);
    const service = makeService(m);
    await service.updateBulk('admin-9', { verification_policy_max_documents: 7 });
    await service.updateBulk('admin-9', { verification_policy_max_documents: 8 });

    const out = await service.historyForKey('verification_policy_max_documents', { limit: 20 });

    expect(out.key).toBe('verification_policy_max_documents');
    expect(out.items).toHaveLength(2);
    expect(out.nextCursor).toBeNull();
  });

  it('reads history for a key that is NOT in the whitelist', async () => {
    // The trail of a key since removed from the schema is exactly the trail
    // most worth keeping readable.
    const m = makeMocks([]);
    const out = await makeService(m).historyForKey('retired_key', { limit: 20 });

    expect(out.key).toBe('retired_key');
    expect(out.items).toEqual([]);
  });
});

describe('OTP channel settings authority', () => {
  it.each(['bulk', 'keyed'] as const)(
    'persists and audits switches between all three modes through the %s path',
    async (path) => {
      const m = makeMocks([makeRow({ key: 'auth.otpChannel', value: 'whatsapp' })]);
      const guard = jest.fn().mockResolvedValue(undefined);
      const service = new AdminSettingsService(m.settings, m.history, m.audit, tx, {
        assertSelectable: guard,
      } as unknown as AuthChannelService);

      const modes = ['email', 'both', 'whatsapp'] as const;
      for (const [index, channel] of modes.entries()) {
        if (path === 'bulk') {
          const result = await service.updateBulk('admin-1', { 'auth.otpChannel': channel });
          expect(result.changedKeys).toEqual(['auth.otpChannel']);
        } else {
          await service.upsert('admin-1', 'auth.otpChannel', channel);
        }

        expect((await service.getBulk()).values['auth.otpChannel']).toBe(channel);
        const settingTx = (m.settings.upsert as jest.Mock).mock.calls[index][1];
        expect(guard).toHaveBeenNthCalledWith(index + 1, channel, 'admin-1', settingTx);
        expect(m.history.append).toHaveBeenNthCalledWith(
          index + 1,
          expect.objectContaining({
            key: 'auth.otpChannel',
            previousValue: index === 0 ? 'whatsapp' : modes[index - 1],
            newValue: channel,
            changedBy: 'admin-1',
          }),
          settingTx,
        );
        expect(m.audit.record).toHaveBeenNthCalledWith(
          index + 1,
          expect.objectContaining({
            adminUserId: 'admin-1',
            type: 'ADMIN_SETTING_UPDATED',
            metadata: expect.objectContaining({
              key: 'auth.otpChannel',
              previousValue: index === 0 ? 'whatsapp' : modes[index - 1],
              newValue: channel,
              source: path,
              changed: true,
            }),
          }),
          settingTx,
        );
      }
    },
  );

  it('guards and audits deleting an email preference before restoring both methods', async () => {
    const m = makeMocks([makeRow({ key: 'auth.otpChannel', value: 'email' })]);
    const guard = jest.fn().mockResolvedValue(undefined);
    const service = new AdminSettingsService(m.settings, m.history, m.audit, tx, {
      assertSelectable: guard,
    } as unknown as AuthChannelService);

    await service.remove('admin-1', 'auth.otpChannel');

    expect((await service.getBulk()).values['auth.otpChannel']).toBe('both');
    const settingTx = (m.settings.delete as jest.Mock).mock.calls[0][1];
    expect(guard).toHaveBeenCalledWith('both', 'admin-1', settingTx);
    expect(m.history.append).toHaveBeenCalledWith(
      {
        key: 'auth.otpChannel',
        previousValue: 'email',
        newValue: null,
        changedBy: 'admin-1',
        reason: 'deleted',
      },
      settingTx,
    );
    expect(m.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        adminUserId: 'admin-1',
        type: 'ADMIN_SETTING_UPDATED',
        metadata: {
          key: 'auth.otpChannel',
          action: 'deleted',
          previousValue: 'email',
          newValue: null,
          source: 'keyed',
        },
      }),
      settingTx,
    );
  });

  it.each(['bulk', 'keyed'] as const)(
    'rejects an unsupported channel on the %s path',
    async (path) => {
      const m = makeMocks();
      const service = makeService(m);
      await expect(
        path === 'bulk'
          ? service.updateBulk('admin-1', { 'auth.otpChannel': 'sms' })
          : service.upsert('admin-1', 'auth.otpChannel', 'sms'),
      ).rejects.toMatchObject({ status: 400 });
      expect(m.settings.upsert).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['bulk', 'whatsapp'],
    ['bulk', 'email'],
    ['keyed', 'whatsapp'],
    ['keyed', 'email'],
    ['bulk', 'both'],
    ['keyed', 'both'],
    ['delete', 'both'],
  ] as const)(
    'never bypasses provider/admin readiness through the %s path to %s',
    async (path, channel) => {
      const m = makeMocks([makeRow({ key: 'auth.otpChannel', value: 'email' })]);
      const guard = jest.fn().mockRejectedValue(new Error('contact must be verified'));
      const service = new AdminSettingsService(m.settings, m.history, m.audit, tx, {
        assertSelectable: guard,
      } as unknown as AuthChannelService);
      await expect(
        path === 'bulk'
          ? service.updateBulk('admin-1', { 'auth.otpChannel': channel })
          : path === 'keyed'
            ? service.upsert('admin-1', 'auth.otpChannel', channel)
            : service.remove('admin-1', 'auth.otpChannel'),
      ).rejects.toThrow('contact must be verified');
      expect(guard).toHaveBeenCalledWith(channel, 'admin-1', expect.anything());
      expect(m.settings.upsert).not.toHaveBeenCalled();
      expect(m.settings.delete).not.toHaveBeenCalled();
      expect(m.history.append).not.toHaveBeenCalled();
      expect(m.audit.record).not.toHaveBeenCalled();
    },
  );
});

describe.each([REALTIME_POLICY_KEY, IDENTITY_SCAN_MODE_KEY])(
  'dedicated setting isolation %s',
  (key) => {
    it('omits the reserved key and rejects detail, history, mutation and deletion', async () => {
      const mocks = makeMocks([makeRow({ key })]);
      const settings = makeService(mocks);
      expect(await settings.list()).toEqual({ items: [] });
      expect((await settings.getBulk()).values).not.toHaveProperty([key]);
      await expect(settings.detail(key)).rejects.toMatchObject({ status: 404 });
      await expect(settings.historyForKey(key, { limit: 5 })).rejects.toMatchObject({
        status: 404,
      });
      await expect(settings.upsert('admin', key, {})).rejects.toMatchObject({ status: 400 });
      await expect(settings.remove('admin', key)).rejects.toMatchObject({ status: 400 });
      await expect(settings.updateBulk('admin', { [key]: true })).rejects.toMatchObject({
        status: 400,
      });
      expect(mocks.settings.upsert).not.toHaveBeenCalled();
      expect(mocks.settings.delete).not.toHaveBeenCalled();
      expect(mocks.history.listByKey).not.toHaveBeenCalled();
    });
  },
);
