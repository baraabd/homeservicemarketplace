import { Module } from '@nestjs/common';
import { ConfigModule } from '../../../config/config.module';
import { PrismaModule } from '../../../infrastructure/prisma/prisma.module';
import { AuthenticationModule } from '../../iam/authentication/authentication.module';
import { AuthorizationModule } from '../../iam/authorization/authorization.module';
import { AuditModule } from '../../iam/audit/audit.module';
import { StripeRuntimeModule } from '../runtime/stripe-runtime.module';
import { StatementImportService } from './statement-import.service';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationExceptionService } from './reconciliation-exception.service';
import { ReconciliationOutboxHandler } from './reconciliation-outbox.handler';
import { ReconciliationController } from './reconciliation.controller';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuthenticationModule,
    AuthorizationModule,
    AuditModule,
    StripeRuntimeModule,
  ],
  controllers: [ReconciliationController],
  providers: [
    StatementImportService,
    ReconciliationExceptionService,
    ReconciliationService,
    ReconciliationOutboxHandler,
  ],
  exports: [ReconciliationService, ReconciliationOutboxHandler],
})
export class ReconciliationModule {}
