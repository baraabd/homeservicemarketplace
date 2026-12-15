import type { PrismaTx } from '@homeservicemarketplace/database';
import type { PrismaService } from '../../prisma/prisma.service';
import { SupportRepository } from './support.repository';

describe('Support desk order', () => {
  it('previews open tickets by queue entry, with a stable tie breaker after release or reopening', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = { supportTicket: { findMany } } as unknown as PrismaTx;
    const repo = new SupportRepository({} as PrismaService);
    await repo.listAdmin('OPEN', 25, 'cursor', tx);
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { status: 'OPEN' },
        orderBy: [{ queueEnteredAt: 'asc' }, { ticketNumber: 'asc' }],
        cursor: { id: 'cursor' },
        skip: 1,
      }),
    );
    await repo.listAdmin(undefined, 25, undefined, tx);
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {},
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });
});
