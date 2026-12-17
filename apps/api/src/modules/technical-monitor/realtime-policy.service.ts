import { Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import {
  DEFAULT_REALTIME_POLICY,
  isRealtimePolicy,
  type RealtimeMonitorSnapshot,
  type RealtimePolicy,
} from '@homeservicemarketplace/contracts';
import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';
import { PlatformSettingHistoryRepository } from '../../infrastructure/persistence/settings/platform-setting-history.repository';
import { lockPlatformSettings } from '../../infrastructure/persistence/settings/platform-setting-lock';
import {
  PlatformSettingRepository,
  REALTIME_POLICY_KEY,
} from '../../infrastructure/persistence/settings/platform-setting.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { AuditService } from '../iam/audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { requireTechnicalStaff } from './technical-staff.guard';

@Injectable()
export class RealtimePolicyService {
  constructor(
    private readonly settings: PlatformSettingRepository,
    private readonly history: PlatformSettingHistoryRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditService,
    private readonly gateway: RealtimeGateway,
  ) {}

  async read(tx?: PrismaTx): Promise<RealtimePolicy> {
    const row = await this.settings.findByKey(REALTIME_POLICY_KEY, tx);
    if (!row) return DEFAULT_REALTIME_POLICY;
    // Never serve arbitrary stored JSON or reset an invalid version to zero.
    if (!isRealtimePolicy(row.value))
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Realtime policy is unavailable.', 503);
    return row.value;
  }

  snapshot(): Promise<Pick<RealtimeMonitorSnapshot, 'policy' | 'history'>> {
    // Use one read snapshot so history cannot describe a newer policy than the form.
    return this.transactions.run(
      async (tx) => {
        const policy = await this.read(tx);
        const rows = await this.history.listByKey({ key: REALTIME_POLICY_KEY, take: 10 }, tx);
        const history = rows.flatMap(({ newValue, changedAt, changedBy, reason }) =>
          isRealtimePolicy(newValue)
            ? [{ version: newValue.version, changedAt: changedAt.toISOString(), changedBy, reason }]
            : [],
        );
        return { policy, history };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async update(actorId: string, value: unknown, reason: string): Promise<RealtimePolicy> {
    if (!isRealtimePolicy(value))
      throw new AppError('VALIDATION_ERROR', 'Invalid realtime policy.', 400);
    const { policy, changed } = await this.transactions.run(async (tx) => {
      await lockAuthAccount(tx, actorId);
      await lockPlatformSettings(tx, [REALTIME_POLICY_KEY]);
      await requireTechnicalStaff(tx, actorId);
      const previous = await this.read(tx);
      if (value.version !== previous.version)
        throw new AppError('CONFLICT', 'Reload the latest realtime policy before saving.', 409);

      const changed = !isDeepStrictEqual(value, previous);
      const policy = changed ? { ...value, version: previous.version + 1 } : previous;
      if (changed) {
        if (!isRealtimePolicy(policy))
          throw new AppError('CONFLICT', 'Realtime policy version limit reached.', 409);
        const key = REALTIME_POLICY_KEY;
        const newValue = policy as unknown as Prisma.JsonValue;
        await this.settings.upsert({ key, value: newValue, updatedBy: actorId }, tx);
        await this.history.append(
          {
            key,
            previousValue: previous as unknown as Prisma.JsonValue,
            newValue,
            changedBy: actorId,
            reason,
          },
          tx,
        );
      }
      // Operator comments stay inside technical history, never general audit logs.
      await this.audit.record(
        {
          type: 'ADMIN_SETTING_UPDATED',
          userId: actorId,
          metadata: {
            reason: REALTIME_POLICY_KEY,
            policyVersion: policy.version,
            outcome: changed ? 'updated' : 'unchanged',
          },
        },
        tx,
      );
      return { policy, changed };
    });

    // Delivery is post-commit and best effort in the gateway. A later
    // authenticated runtime read also recovers the latest policy.
    if (changed) this.gateway.emitPolicy(policy);
    return policy;
  }
}
