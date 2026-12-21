import { Inject, Injectable } from '@nestjs/common';
import type { IdentityScanSettings } from '@homeservicemarketplace/contracts';

import { AppConfigService } from '../../../config/app-config.service';
import { lockAuthAccount } from '../../../infrastructure/persistence/iam/auth-account-lock';
import { PlatformSettingHistoryRepository } from '../../../infrastructure/persistence/settings/platform-setting-history.repository';
import { lockPlatformSettings } from '../../../infrastructure/persistence/settings/platform-setting-lock';
import { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import {
  IDENTITY_SCAN_MODE_KEY,
  readIdentityScanMode,
} from '../../provider/verification/media/identity-scan-mode';
import {
  MALWARE_SCANNER_PORT,
  MalwareScannerPort,
} from '../../provider/verification/media/malware-scanner.port';
import { AdminAuditService } from '../admin-audit.service';

export const SCAN_SETTINGS_ACCESS = ['verification:policy:manage'] as const;

@Injectable()
export class IdentityScanSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    private readonly settings: PlatformSettingRepository,
    private readonly history: PlatformSettingHistoryRepository,
    private readonly audit: AdminAuditService,
    private readonly config: AppConfigService,
    @Inject(MALWARE_SCANNER_PORT) private readonly scanner: MalwareScannerPort,
  ) {}

  private get configured(): boolean {
    return (
      this.config.get('EVIDENCE_SCAN_WORKER_ENABLED') === true &&
      this.config.get('EVIDENCE_SCANNER_DRIVER') === 'clamav' &&
      this.scanner.isRealScanner &&
      this.scanner.scannerId === 'clamav'
    );
  }

  // This diagnostic never accepts caller-supplied bytes or a remote address.
  // A positive scan of a fixed synthetic sample is stronger than a TCP ping.
  private async probe(): Promise<boolean> {
    if (!this.configured) return false;
    try {
      const result = await this.scanner.scan({
        assetId: 'identity-scan-readiness',
        bytes: Buffer.from('HSM scanner readiness check'),
        signal: AbortSignal.timeout(8000),
      });
      return result.state === 'CLEAN' && result.scannerId === this.scanner.scannerId;
    } catch {
      return false;
    }
  }

  async read(testConnection = false): Promise<IdentityScanSettings> {
    const ready = testConnection ? await this.probe() : null;
    const mode = await readIdentityScanMode(this.prisma.client);
    return { mode, configured: this.configured, ready };
  }

  async update(
    adminUserId: string,
    mode: IdentityScanSettings['mode'],
  ): Promise<IdentityScanSettings> {
    // Never hold database locks during scanner I/O, or rely on a prior browser test.
    const ready = mode === 'CLAMAV' ? await this.probe() : null;
    if (ready === false) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'ClamAV is not ready.', 503);
    }
    const key = IDENTITY_SCAN_MODE_KEY;
    await this.transactions.run(async (tx) => {
      await lockAuthAccount(tx, adminUserId);
      await lockPlatformSettings(tx, [key]);
      if (!(await hasCurrentAdminMembership(tx, adminUserId, SCAN_SETTINGS_ACCESS))) {
        throw new AppError('FORBIDDEN', 'Verification policy management is required.', 403);
      }
      const previousValue = await readIdentityScanMode(tx);
      const changed = previousValue !== mode;
      if (changed) {
        await this.settings.upsert({ key, value: mode, updatedBy: adminUserId }, tx);
        await this.history.append(
          { key, previousValue, newValue: mode, changedBy: adminUserId },
          tx,
        );
      }
      await this.audit.record(
        {
          type: 'ADMIN_SETTING_UPDATED',
          adminUserId,
          metadata: { key, previousValue, newValue: mode, changed, source: 'identity' },
        },
        tx,
      );
    });
    return { mode, configured: this.configured, ready };
  }
}
