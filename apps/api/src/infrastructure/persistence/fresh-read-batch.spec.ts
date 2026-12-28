import { FreshReadBatch } from './fresh-read-batch';
import { SessionRepository } from './iam/session.repository';
import { SessionValidationService } from '../../modules/iam/authentication/services/session-validation.service';

describe('Concurrent authoritative reads', () => {
  it('combines arrivals across separate promise continuations before dispatch', async () => {
    const read = jest.fn(async (keys: string[]) => keys);
    const batch = new FreshReadBatch(read);
    const first = batch.get('first');
    await Promise.resolve();
    const second = batch.get('second');
    expect(await Promise.all([first, second])).toEqual(['first', 'second']);
    expect(read.mock.calls).toEqual([[['first', 'second']]]);
  });

  it('bounds each query and never reuses a positive result already in flight', async () => {
    let finish!: (values: number[]) => void;
    const read = jest.fn(async (keys: string[]) => keys.map(() => 0));
    read.mockImplementationOnce(() => new Promise<number[]>((resolve) => (finish = resolve)));
    const batch = new FreshReadBatch(read);
    const first = batch.get('same');
    await new Promise((resolve) => setImmediate(resolve));
    expect(read).toHaveBeenCalledTimes(1);
    const next = await Promise.all(Array.from({ length: 130 }, () => batch.get('same')));
    expect(read.mock.calls.map(([keys]) => keys.length)).toEqual([1, 64, 64, 2]);
    expect(next).toEqual(Array(130).fill(0));
    finish([1]);
    expect(await first).toBe(1);
  });

  it('fails every grouped lookup on an incomplete or failed read and recovers on a fresh query', async () => {
    const read = jest.fn(async (keys: string[]) => keys);
    read.mockResolvedValueOnce(['one']).mockRejectedValueOnce(new Error('database unavailable'));
    const batch = new FreshReadBatch(read);
    for (const reason of ['Incomplete read batch', 'database unavailable']) {
      const result = await Promise.allSettled([batch.get('one'), batch.get('two')]);
      for (const entry of result)
        expect(entry).toMatchObject({ status: 'rejected', reason: new Error(reason) });
    }
    await expect(batch.get('three')).resolves.toBe('three');
  });

  it('maps session rows by id and validates each original credential, including duplicated and missing ids', async () => {
    const row = (id: string) => ({
      id,
      userId: 'owner-' + id,
      currentJti: 'current',
      clientKind: id === 'b' ? 'MOBILE' : 'WEB',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      standingUserId: 'owner-' + id,
      standingStatus: 'ACTIVE',
      standingIsActive: true,
      standingDeletedAt: null,
    });
    const query = jest
      .fn()
      .mockResolvedValueOnce([row('b'), { ...row('c'), revokedAt: new Date() }, row('a')]);
    const sessions = new SessionRepository({ client: { $queryRaw: query } } as never);
    const gate = new SessionValidationService(sessions);
    const check = (sessionId: string, jti = 'current') =>
      gate.assertSessionActive({ userId: 'owner-' + sessionId, sessionId, jti });
    const results = await Promise.allSettled([
      check('a'),
      check('b'),
      check('a', 'old'),
      check('c'),
      check('missing'),
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(results.slice(0, 2)).toEqual([
      { status: 'fulfilled', value: 'WEB' },
      { status: 'fulfilled', value: 'MOBILE' },
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      'fulfilled',
      'fulfilled',
      'rejected',
      'rejected',
      'rejected',
    ]);
    query.mockResolvedValueOnce([{ ...row('a'), standingIsActive: false }]);
    await expect(check('a')).rejects.toMatchObject({ status: 401 });
    expect(query).toHaveBeenCalledTimes(2);
  });
});
