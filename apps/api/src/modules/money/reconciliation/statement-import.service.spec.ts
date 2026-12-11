import { clock, fixture } from '../../../../test/support/r29-stripe.fixture';
import {
  normalizeStatementPage,
  StatementImportService,
  type StatementScope,
} from './statement-import.service';

const scope: StatementScope = {
  adapterId: 'hsm.stripe.v1',
  mode: 'SANDBOX',
  accountReference: 'acct_fixture',
  currency: 'USD',
  startsAt: new Date(clock - 86_400_000),
  endsAt: new Date(clock),
};
function charge() {
  return {
    id: 'txn_collection1',
    object: 'balance_transaction',
    amount: 1000,
    fee: 30,
    net: 970,
    currency: 'usd',
    created: clock / 1000 - 10,
    status: 'available',
    type: 'charge',
    source: {
      id: 'ch_collection1',
      object: 'charge',
      livemode: false,
      payment_intent: 'pi_collection1',
      amount: 1000,
      amount_captured: 1000,
      currency: 'usd',
      paid: true,
      captured: true,
      status: 'succeeded',
      billing_details: { email: 'private@example.test' },
      metadata: { secret: 'private' },
    },
  };
}
function page(data: unknown[], hasMore = false) {
  return { object: 'list', has_more: hasMore, data };
}
describe('R34 independent statement normalization', () => {
  it('preserves exact minor units and drops customer/provider metadata', () => {
    const result = normalizeStatementPage(page([charge()]), scope, null);
    expect(result).toMatchObject({
      sourceComplete: true,
      nextCursor: null,
      observations: [
        {
          kind: 'COLLECTION',
          externalOperationId: 'pi_collection1',
          amountMinor: '1000',
          feeMinor: '30',
          netMinor: '970',
          available: true,
          outcome: 'SUCCEEDED',
          sourceCurrency: 'USD',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/private|billing_details|metadata/u);
    expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/u);
  });
  it('separates immutable facts from mutable availability/outcomes', () => {
    const initial = charge();
    initial.status = 'pending';
    initial.source.status = 'pending';
    initial.source.paid = false;
    const pending = normalizeStatementPage(page([initial]), scope, null);
    const settled = normalizeStatementPage(page([charge()]), scope, null);
    expect(pending.observations[0].factDigest).toBe(settled.observations[0].factDigest);
    expect(pending.evidenceDigest).not.toBe(settled.evidenceDigest);
    expect(pending.observations[0].outcome).toBe('PENDING');
  });
  it('accepts a sandbox refund from authenticated source without inventing a refund livemode property', () => {
    const refund = {
      ...charge(),
      id: 'txn_refund1',
      amount: -1000,
      fee: 0,
      net: -1000,
      type: 'refund',
      source: {
        id: 're_refund1',
        object: 'refund',
        payment_intent: 'pi_collection1',
        amount: 1000,
        currency: 'usd',
        status: 'succeeded',
      },
    };
    expect(normalizeStatementPage(page([refund]), scope, null).observations[0]).toMatchObject({
      kind: 'REFUND',
      externalOperationId: 're_refund1',
      amountMinor: '-1000',
      outcome: 'SUCCEEDED',
    });
  });
  it.each([
    { currency: 'eur' },
    { amount: Number.MAX_SAFE_INTEGER + 1 },
    { net: 969 },
    { created: clock / 1000 },
    { created: clock / 1000 - 86401 },
    { source: 'ch_unexpanded' },
    { source: { ...charge().source, livemode: true } },
    { source: { ...charge().source, amount: 1.5 } },
  ])('rejects invalid scope, arithmetic or expanded payment authority %#', (patch) => {
    expect(() => normalizeStatementPage(page([{ ...charge(), ...patch }]), scope, null)).toThrow();
  });
  it('distinguishes captured payment authority from balance availability', () => {
    const row = charge();
    row.source.captured = false;
    expect(normalizeStatementPage(page([row]), scope, null).observations[0]).toMatchObject({
      available: true,
      outcome: 'PENDING',
    });
  });
  it('keeps unsupported balance lines explicit instead of suppressing differences', () => {
    const row = { ...charge(), type: 'stripe_fee', source: null };
    expect(normalizeStatementPage(page([row]), scope, null).observations[0]).toMatchObject({
      kind: 'OTHER',
      outcome: 'UNSUPPORTED',
    });
  });
  it('bounds pagination and rejects duplicate or non-advancing pages', () => {
    expect(normalizeStatementPage(page([charge()], true), scope, null).nextCursor).toBe(
      'txn_collection1',
    );
    expect(() => normalizeStatementPage(page([], true), scope, null)).toThrow();
    expect(() => normalizeStatementPage(page([charge(), charge()]), scope, null)).toThrow();
    expect(() =>
      normalizeStatementPage(page([charge()], true), scope, 'txn_collection1'),
    ).toThrow();
    expect(() =>
      normalizeStatementPage(
        page(Array.from({ length: 26 }, (_, i) => ({ ...charge(), id: `txn_${i}` }))),
        scope,
        null,
      ),
    ).toThrow();
  });
  it('rejects oversized or non-JSON input without reflecting the payload', () => {
    expect(() =>
      normalizeStatementPage({ ...page([charge()]), private: 'x'.repeat(524_288) }, scope, null),
    ).toThrow();
    expect(() => normalizeStatementPage({ bigint: 1n }, scope, null)).toThrow();
  });
  it('only reads the explicitly configured account/currency and rejects credentials expired during I/O', async () => {
    const f = fixture();
    const sdk = { statementPage: jest.fn().mockResolvedValue(page([])) };
    const importer = new StatementImportService(sdk as never, f.config);
    await expect(
      importer.page({ ...scope, accountReference: 'acct_other' }, null),
    ).rejects.toThrow();
    expect(sdk.statementPage).not.toHaveBeenCalled();
    expect(() => importer.scope('EUR')).toThrow();
    sdk.statementPage.mockImplementation(async () => {
      jest.spyOn(f.config, 'requireEnabled').mockImplementation(() => {
        throw new Error('expired');
      });
      return page([]);
    });
    await expect(importer.page(scope, null)).rejects.toThrow();
  });
});
