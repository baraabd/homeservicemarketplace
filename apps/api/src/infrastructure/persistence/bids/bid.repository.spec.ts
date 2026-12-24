import type { PrismaService } from '../../prisma/prisma.service';
import { BidRepository } from './bid.repository';

describe('customer bid price order', () => {
  it('keeps the database order for each verified group and never ranks unknown units by amount', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'fixed', amountScale: 2, amount: 13000 },
      { id: 'hourly', amountScale: 2, amount: 1000 },
      { id: 'legacy-b', amountScale: null, amount: 10 },
      { id: 'legacy-a', amountScale: null, amount: 90 },
    ]);
    const repo = new BidRepository({ client: { bid: { findMany } } } as unknown as PrismaService);
    const bids = await repo.listForRequest({ requestId: 'request', sort: 'price' });
    expect(bids.map((bid) => bid.id)).toEqual(['fixed', 'hourly', 'legacy-a', 'legacy-b']);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
