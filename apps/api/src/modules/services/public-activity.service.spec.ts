import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PublicActivityController } from './public-activity.controller';
import { PublicActivityService } from './public-activity.service';

const now = Date.parse('2026-12-31T12:04:30Z');
const counts = {
  requests: 17,
  requesters: 5,
  offers: 32,
  offerProviders: 7,
  offerRecipients: 6,
  completed: 8,
  jobCustomers: 5,
  jobProviders: 5,
};

function fixture(changes: Partial<typeof counts> = {}) {
  const query = jest.fn().mockResolvedValue([{ ...counts, ...changes, name: 'private' }]);
  const service = new PublicActivityService({
    client: { $queryRaw: query },
  } as unknown as PrismaService);
  return { query, controller: new PublicActivityController(service) };
}

describe('Public service activity', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('only emits rounded totals and an aligned timestamp, sharing one read per window', async () => {
    const { query, controller } = fixture();
    const [first, second] = await Promise.all([controller.summary(), controller.summary()]);
    expect(first).toEqual({
      asOf: '2026-12-31T12:00:00.000Z',
      requests: 15,
      offers: 30,
      completed: 5,
    });
    expect(second).toEqual(first);
    await controller.summary();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0].values).toEqual(
      expect.arrayContaining([new Date('2026-12-30T12:00:00Z'), new Date('2026-12-31T12:00:00Z')]),
    );
    jest.mocked(Date.now).mockReturnValue(now + 30_000);
    expect((await controller.summary()).asOf).toBe('2026-12-31T12:05:00.000Z');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['requesters', 'requests'],
    ['offerRecipients', 'offers'],
    ['offerProviders', 'offers'],
    ['jobCustomers', 'completed'],
    ['jobProviders', 'completed'],
  ])('withholds %s below the distinct participant floor', async (cohort, metric) => {
    const { controller } = fixture({ [cohort]: 4 });
    expect(await controller.summary()).toHaveProperty(metric, null);
  });

  it('makes no claims on a failed read and recovers without a retry storm', async () => {
    const { query, controller } = fixture();
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(controller.summary()).rejects.toThrow('database unavailable');
    await expect(controller.summary()).rejects.toThrow('database unavailable');
    expect(query).toHaveBeenCalledTimes(1);
    jest.mocked(Date.now).mockReturnValue(now + 15_000);
    await expect(controller.summary()).resolves.toMatchObject({ requests: 15 });
  });
});
