import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { BookingsService } from './bookings.service';

@Injectable()
export class CashAutoCloseJob implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly logger = new Logger(CashAutoCloseJob.name);

  constructor(
    private readonly db: PrismaService,
    private readonly bookings: BookingsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runOnce()
        .catch(() => this.logger.warn('Cash confirmation sweep failed'))
        .finally(() => {
          this.running = undefined;
        });
    }, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  async runOnce() {
    // Exclude disputes at selection time to prevent a page of disputed
    // bookings starving the rest. Rechecked under lock before every write.
    const candidates = await this.db.client.jobExecution.findMany({
      where: {
        completedAt: null,
        autoCloseAt: { lte: new Date() },
        markedFinishedAt: { not: null },
        booking: {
          deletedAt: null,
          status: 'IN_PROGRESS',
          disputes: {
            none: { deletedAt: null, status: { in: ['OPEN', 'IN_REVIEW'] } },
          },
        },
      },
      orderBy: [{ autoCloseAt: 'asc' }, { bookingId: 'asc' }],
      select: { bookingId: true },
      take: 50,
    });
    for (const { bookingId } of candidates) {
      try {
        await this.bookings.autoCloseCash(bookingId);
      } catch {
        this.logger.warn('Cash confirmation closure failed and will be retried');
      }
    }
  }
}
