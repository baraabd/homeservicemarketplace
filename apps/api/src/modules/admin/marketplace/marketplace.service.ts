import { entityReference } from '../../../shared/identity/entity-reference';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { marketplaceRecord, marketplaceSelect, type MarketplaceKind } from './marketplace-record';

@Injectable()
export class AdminMarketplaceService {
  constructor(private readonly prisma: PrismaService) {}

  async read(kind: MarketplaceKind, id: string) {
    const db = this.prisma.client;
    const lookup = entityReference(id);
    const where = {
      ...lookup,
      deletedAt: null,
      request: { deletedAt: null },
      provider: { deletedAt: null },
    };
    const row =
      kind === 'requests'
        ? await db.serviceRequest.findFirst({
            where: { ...lookup, deletedAt: null },
            select: marketplaceSelect.requests,
          })
        : kind === 'bids'
          ? await db.bid.findFirst({ where, select: marketplaceSelect.bids })
          : await db.booking.findFirst({ where, select: marketplaceSelect.bookings });
    if (!row) throw new NotFoundException();
    return marketplaceRecord(row);
  }
}
