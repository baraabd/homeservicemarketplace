import type { Provider } from '@nestjs/common';
import type { PrismaClient } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { AuditEventRepository } from '../../src/infrastructure/persistence/iam/audit-event.repository';
import { LedgerRepository } from '../../src/infrastructure/persistence/ledger/ledger.repository';
import { NotificationRepository } from '../../src/infrastructure/persistence/notifications/notification.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { LocalDiskRestrictedStorageAdapter } from '../../src/infrastructure/storage/local-disk-restricted-storage.adapter';
import { RESTRICTED_OBJECT_STORAGE } from '../../src/infrastructure/storage/restricted-object-storage.port';
import { ShamCashReceiptService } from '../../src/modules/annual-plans/shamcash-receipt.service';
import { AnnualSandboxService } from '../../src/modules/annual-plans/annual-sandbox.service';
import { ShamCashService } from '../../src/modules/annual-plans/shamcash.service';
import { AuditService } from '../../src/modules/iam/audit/audit.service';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';
import { SubscriptionActivationService } from '../../src/modules/money/domain/subscription-activation.service';
import { LedgerService } from '../../src/modules/money/ledger/ledger.service';
import { EntitlementUsageService } from '../../src/modules/money/entitlements/entitlement-usage.service';
import {
  SUBSCRIPTION_CLOCK,
  systemSubscriptionClock,
} from '../../src/modules/money/entitlements/entitlement-policy';
import { PlanVersionService } from '../../src/modules/money/subscriptions/plan-version.service';
import { SubscriptionActivationParticipant } from '../../src/modules/money/subscriptions/subscription-activation.participant';
import {
  SUBSCRIPTION_LIFECYCLE_POLICY,
  SubscriptionLifecycleService,
  unresolvedSubscriptionPolicy,
} from '../../src/modules/money/subscriptions/subscription-lifecycle.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { MALWARE_SCANNER_PORT } from '../../src/modules/provider/verification/media/malware-scanner.port';

/** Real ledger and private on-disk evidence with a synthetic scanner for test PNGs. */
export function annualPaymentProviders(prisma: PrismaClient, root: string): Provider[] {
  return [
    { provide: PrismaService, useValue: { client: prisma } },
    {
      provide: AppConfigService,
      useValue: {
        get: (key: string) => {
          if (key === 'APP_ENV' || key === 'NODE_ENV') return process.env[key];
          if (key === 'MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED') return process.env[key] === 'true';
          if (key === 'RESTRICTED_STORAGE_DIR') return root;
          return undefined;
        },
      },
    },
    { provide: PermissionResolverService, useValue: {} },
    { provide: RESTRICTED_OBJECT_STORAGE, useClass: LocalDiskRestrictedStorageAdapter },
    {
      provide: MALWARE_SCANNER_PORT,
      useValue: {
        scannerId: 'fixture',
        isRealScanner: true,
        scan: async () => ({ scannerId: 'fixture', state: 'CLEAN' }),
      },
    },
    { provide: SUBSCRIPTION_CLOCK, useValue: systemSubscriptionClock },
    { provide: SUBSCRIPTION_LIFECYCLE_POLICY, useValue: unresolvedSubscriptionPolicy },
    AuditService,
    AuditEventRepository,
    OutboxRepository,
    LedgerRepository,
    LedgerService,
    NotificationsService,
    NotificationRepository,
    TransactionRunner,
    SubscriptionActivationService,
    SubscriptionActivationParticipant,
    SubscriptionLifecycleService,
    EntitlementUsageService,
    PlanVersionService,
    ShamCashReceiptService,
    AnnualSandboxService,
    ShamCashService,
  ];
}
