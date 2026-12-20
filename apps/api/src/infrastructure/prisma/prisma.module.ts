import { Global, Module } from '@nestjs/common';

import { MarketplaceWriteAdmission } from './marketplace-write-admission';
import { PrismaService } from './prisma.service';
import { TransactionRunner } from './transaction.runner';

@Global()
@Module({
  providers: [PrismaService, TransactionRunner, MarketplaceWriteAdmission],
  exports: [PrismaService, TransactionRunner, MarketplaceWriteAdmission],
})
export class PrismaModule {}
