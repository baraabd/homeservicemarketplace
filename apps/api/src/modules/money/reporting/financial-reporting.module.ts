import { Module } from '@nestjs/common';

import { AuthenticationModule } from '../../iam/authentication/authentication.module';
import { AuthorizationModule } from '../../iam/authorization/authorization.module';
import { MoneyModule } from '../money.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { FinancialExportService } from './financial-export.service';
import {
  FinancialReportController,
  ProviderFinancialHistoryController,
} from './financial-report.controller';
import {
  FINANCIAL_RECONCILIATION_STATUS,
  FinancialReportService,
} from './financial-report.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule, MoneyModule, ReconciliationModule],
  controllers: [FinancialReportController, ProviderFinancialHistoryController],
  providers: [
    FinancialReportService,
    FinancialExportService,
    {
      provide: FINANCIAL_RECONCILIATION_STATUS,
      useExisting: ReconciliationService,
    },
  ],
  exports: [FinancialReportService, FINANCIAL_RECONCILIATION_STATUS],
})
export class FinancialReportingModule {}
