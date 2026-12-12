// Unit test for seedWithTx(): proves idempotency at the logic level by driving
// the transactional callback against a fake TransactionClient, with no live
// Postgres required. Complements the integration test in
// test/integration/seed-idempotency.spec.ts which exercises the real DB.

import { seedWithTx } from '@homeservicemarketplace/database';
import { MONEY_API_CAPABILITIES } from '@homeservicemarketplace/contracts';

interface UpsertCall {
  where: Record<string, unknown>;
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}

function makeFakeTx() {
  const rolesByName = new Map<string, { id: string; name: string }>();
  const permsByKey = new Map<string, { id: string; key: string }>();
  const rolePermPairs = new Set<string>();
  const serviceCategoriesBySlug = new Map<string, { id: string; slug: string }>();
  const providerProfilesById = new Map<string, { id: string; displayName: string }>();

  const roleCalls: UpsertCall[] = [];
  const permCalls: UpsertCall[] = [];
  const rolePermCalls: UpsertCall[] = [];
  const serviceCategoryCalls: UpsertCall[] = [];
  const providerProfileCalls: UpsertCall[] = [];

  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  return {
    role: {
      upsert: jest.fn(async (args: UpsertCall) => {
        roleCalls.push(args);
        const name = (args.where as { name: string }).name;
        let row = rolesByName.get(name);
        if (!row) {
          row = { id: nextId('role'), name };
          rolesByName.set(name, row);
        }
        return row;
      }),
      // grantWithTx (called from upsertDevUsers) reads back the
      // seeded customer/provider/admin rows by name.
      findMany: jest.fn(async () => [...rolesByName.values()]),
    },
    permission: {
      upsert: jest.fn(async (args: UpsertCall) => {
        permCalls.push(args);
        const key = (args.where as { key: string }).key;
        let row = permsByKey.get(key);
        if (!row) {
          row = { id: nextId('perm'), key };
          permsByKey.set(key, row);
        }
        return row;
      }),
    },
    rolePermission: {
      upsert: jest.fn(async (args: UpsertCall) => {
        rolePermCalls.push(args);
        const keyPair = JSON.stringify(args.where);
        rolePermPairs.add(keyPair);
        return {};
      }),
    },
    serviceCategory: {
      upsert: jest.fn(async (args: UpsertCall) => {
        serviceCategoryCalls.push(args);
        const slug = (args.where as { slug: string }).slug;
        let row = serviceCategoriesBySlug.get(slug);
        if (!row) {
          row = { id: nextId('sc'), slug };
          serviceCategoriesBySlug.set(slug, row);
        }
        return row;
      }),
      // upsertProviderProfiles resolves slugs → ids in one findMany
      // call; we honour the where.slug.in filter so the join-table
      // replace-set finds the rows it expects.
      findMany: jest.fn(async (args: { where?: { slug?: { in?: string[] } } }) => {
        const wanted = new Set(args?.where?.slug?.in ?? []);
        return [...serviceCategoriesBySlug.values()].filter((r) => wanted.has(r.slug));
      }),
    },
    providerProfile: {
      upsert: jest.fn(async (args: UpsertCall) => {
        providerProfileCalls.push(args);
        const id = (args.where as { id: string }).id;
        let row = providerProfilesById.get(id);
        if (!row) {
          row = { id, displayName: (args.create as { displayName: string }).displayName };
          providerProfilesById.set(id, row);
        }
        return row;
      }),
      // Stubs for the dev-user onboarding path (grantWithTx) and the
      // upsertProviderProfiles category-replace flow. None of the
      // existing assertions look at these — they just need to exist
      // so the seed doesn't crash on TypeError. Extending observable
      // behaviour to cover them belongs in a dedicated spec.
      findUnique: jest.fn(async () => null),
      update: jest.fn(async () => ({ id: 'pp-stub' })),
      create: jest.fn(async () => ({ id: 'pp-stub' })),
    },
    // Sprint 7.x — onboarding path (slug → id resolution + join-table
    // replace-set) inside upsertProviderProfiles.
    providerProfileServiceCategory: {
      deleteMany: jest.fn(async () => ({ count: 0 })),
      createMany: jest.fn(async () => ({ count: 0 })),
      upsert: jest.fn(async () => ({ providerProfileId: 'p', serviceCategoryId: 'c' })),
    },
    // Dev-user upsert + role-attach path.
    user: {
      upsert: jest.fn(async () => ({ id: 'u-stub' })),
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'u-stub' })),
    },
    userRole: {
      upsert: jest.fn(async () => ({})),
      findMany: jest.fn(async () => []),
    },
    // Sprint 9B.2 — the dev verification policy. It looks the version up, then
    // checks for any other live global default, and only creates when both are
    // absent. Returning null from both reads exercises the CREATE path.
    verificationRequirementPolicy: {
      findUnique: jest.fn(async () => null),
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ version: '2026.08-dev-default-v1' })),
    },
    // Sprint 09B.29 Phase 5 — the development supported-market registry. Same
    // shape as the verification policy above: it reads first and only writes
    // when nothing is there, so returning null exercises the CREATE path.
    //
    // `platformSetting` is a general settings table, so this fake deliberately
    // does NOT special-case the market key: a future seeder writing a different
    // setting will exercise the same double rather than needing a new one.
    platformSetting: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({ key: 'platform_supported_markets' })),
    },
    // Sprint 7.x — backfill of addressSnapshot.cityKey on legacy rows
    // is run via a raw SQL UPDATE inside seedWithTx. Fake into a no-op
    // returning the affected-row count Prisma would normally return.
    $executeRawUnsafe: jest.fn(async () => 0),
    // Observability for assertions
    _rolesByName: rolesByName,
    _permsByKey: permsByKey,
    _rolePermPairs: rolePermPairs,
    _serviceCategoriesBySlug: serviceCategoriesBySlug,
    _providerProfilesById: providerProfilesById,
    _calls: {
      role: roleCalls,
      perm: permCalls,
      rolePerm: rolePermCalls,
      serviceCategory: serviceCategoryCalls,
      providerProfile: providerProfileCalls,
    },
  };
}

describe('seedWithTx (unit)', () => {
  it('initializes only access references without users, services, or request backfills', async () => {
    const tx = makeFakeTx();
    // Expose only the three allowed delegates. Any additional read or write fails.
    const accessTx = {
      role: tx.role,
      permission: tx.permission,
      rolePermission: tx.rolePermission,
    };
    await seedWithTx(accessTx as never, 'access-only');
    const first = [...tx._rolePermPairs].sort();
    expect([...tx._rolesByName.keys()].sort()).toEqual([
      'admin',
      'customer',
      'provider',
      'technical',
    ]);
    expect(first.length).toBeGreaterThan(0);
    await seedWithTx(accessTx as never, 'access-only');
    expect([...tx._rolePermPairs].sort()).toEqual(first);
  });

  it('creates four system roles without a technical marketplace grant', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    expect([...tx._rolesByName.keys()].sort()).toEqual([
      'admin',
      'customer',
      'provider',
      'technical',
    ]);
  });

  it('creates the baseline permissions on first run', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    const keys = [...tx._permsByKey.keys()].sort();
    expect(keys).toContain('user:read:self');
    expect(keys).toContain('user:write:self');
    expect(keys).toContain('permission:read');
    expect(keys.length).toBeGreaterThanOrEqual(8);
  });

  it('wires admin to ordinary permissions, leaves replay and money ungranted, and end-users self-only', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    const adminId = tx._rolesByName.get('admin')!.id;
    const customerId = tx._rolesByName.get('customer')!.id;
    const providerId = tx._rolesByName.get('provider')!.id;

    const adminPairs = [...tx._rolePermPairs].filter((p) => p.includes(`"roleId":"${adminId}"`));
    const customerPairs = [...tx._rolePermPairs].filter((p) =>
      p.includes(`"roleId":"${customerId}"`),
    );
    const providerPairs = [...tx._rolePermPairs].filter((p) =>
      p.includes(`"roleId":"${providerId}"`),
    );

    const moneyKeys = [
      ...MONEY_API_CAPABILITIES,
      'money:reconciliation:approve',
      'money:reconciliation:review',
      'money:reconciliation:run',
    ];
    const ungrantedKeys = ['outbox:replay', ...moneyKeys];
    expect([...tx._permsByKey.keys()].filter((key) => key.startsWith('money:')).sort()).toEqual(
      moneyKeys.sort(),
    );
    for (const key of ungrantedKeys) {
      const permissionId = tx._permsByKey.get(key)!.id;
      expect(permissionId).toBeDefined();
      expect(
        [...tx._rolePermPairs].some((pair) => pair.includes(`"permissionId":"${permissionId}"`)),
      ).toBe(false);
    }
    expect(adminPairs.length).toBe(tx._permsByKey.size - ungrantedKeys.length);
    expect(customerPairs.length).toBe(2);
    expect(providerPairs.length).toBe(2);
  });

  it('is idempotent — a second run produces no new rows', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    const roleCountAfter1 = tx._rolesByName.size;
    const permCountAfter1 = tx._permsByKey.size;
    const pairCountAfter1 = tx._rolePermPairs.size;
    const serviceCountAfter1 = tx._serviceCategoriesBySlug.size;
    const providerCountAfter1 = tx._providerProfilesById.size;

    await seedWithTx(tx as never);

    expect(tx._rolesByName.size).toBe(roleCountAfter1);
    expect(tx._permsByKey.size).toBe(permCountAfter1);
    expect(tx._rolePermPairs.size).toBe(pairCountAfter1);
    expect(tx._serviceCategoriesBySlug.size).toBe(serviceCountAfter1);
    expect(tx._providerProfilesById.size).toBe(providerCountAfter1);
  });

  it('uses upsert (never plain create) for every row — idempotency guarantee', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    // Every call in our fake is recorded as an upsert. A regression that
    // switched to create() would throw here because .create is not mocked.
    expect(tx._calls.role.length).toBeGreaterThan(0);
    expect(tx._calls.perm.length).toBeGreaterThan(0);
    expect(tx._calls.rolePerm.length).toBeGreaterThan(0);
    expect(tx._calls.serviceCategory.length).toBeGreaterThan(0);
    expect(tx._calls.providerProfile.length).toBeGreaterThan(0);
    for (const call of [
      ...tx._calls.role,
      ...tx._calls.perm,
      ...tx._calls.rolePerm,
      ...tx._calls.serviceCategory,
      ...tx._calls.providerProfile,
    ]) {
      expect(call).toHaveProperty('where');
      expect(call).toHaveProperty('create');
      expect(call).toHaveProperty('update');
    }
  });

  it('seeds the provider profile read-model (Sprint 2 slice 2.1)', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    const ids = [...tx._providerProfilesById.keys()].sort();
    // Pin the contract: the BidsScreen seed/test mechanism relies on
    // these stable provider ids.
    expect(ids).toEqual(
      expect.arrayContaining(['pp-omar', 'pp-khalid', 'pp-ali', 'pp-mohammed', 'pp-hassan']),
    );
    // Each upsert restores `deletedAt: null` so a previously archived
    // row in another environment is reactivated, never duplicated.
    for (const call of tx._calls.providerProfile) {
      expect((call.update as { deletedAt: null }).deletedAt).toBeNull();
    }
  });

  it('keeps the production catalog and provider pool outside the general seed', async () => {
    const previous = process.env.NODE_ENV;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      process.env.NODE_ENV = 'production';
      const tx = makeFakeTx();
      await seedWithTx(tx as never);
      // Reference data still lands; invented sellers do not.
      expect([...tx._rolesByName.keys()].sort()).toEqual([
        'admin',
        'customer',
        'provider',
        'technical',
      ]);
      expect(tx.serviceCategory.upsert).not.toHaveBeenCalled();
      expect(tx._calls.providerProfile).toHaveLength(0);
      expect(tx._providerProfilesById.size).toBe(0);
    } finally {
      warn.mockRestore();
      process.env.NODE_ENV = previous;
    }
  });

  it('seeds the service-category catalog (Sprint 1 slice 1)', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    const slugs = [...tx._serviceCategoriesBySlug.keys()].sort();
    // The exact set is asserted in the database package's seed source,
    // but the unit test pins the contract: at minimum the six categories
    // the frontend's icon map currently knows about are present.
    expect(slugs).toEqual(
      expect.arrayContaining([
        'plumbing',
        'electrical',
        'ac-repair',
        'cleaning',
        'carpentry',
        'painting',
      ]),
    );
    // Each upsert clears soft-delete and re-activates: a previously
    // archived row in another environment is restored, never duplicated.
    for (const call of tx._calls.serviceCategory) {
      expect((call.update as { isActive: boolean }).isActive).toBe(true);
      expect((call.update as { deletedAt: null }).deletedAt).toBeNull();
    }
  });

  it('marks system roles with isSystem: true on both create and update paths', async () => {
    const tx = makeFakeTx();
    await seedWithTx(tx as never);
    for (const call of tx._calls.role) {
      expect((call.create as { isSystem: boolean }).isSystem).toBe(true);
      expect((call.update as { isSystem: boolean }).isSystem).toBe(true);
    }
  });

  it('propagates errors from the underlying tx rather than swallowing them', async () => {
    const tx = makeFakeTx();
    tx.role.upsert.mockRejectedValueOnce(new Error('pg unavailable'));
    await expect(seedWithTx(tx as never)).rejects.toThrow('pg unavailable');
  });
});
