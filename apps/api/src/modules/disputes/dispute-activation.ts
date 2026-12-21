import { Injectable, Module } from '@nestjs/common';
import type { DisputeActivationStatus } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { DISPUTE_INTAKE_SETTING, parseIntakePolicy } from './dispute-intake.policy';
import { WorkspaceCipher } from './workspace/workspace-cipher.service';
import { WORKSPACE_SETTING, workspacePolicy } from './workspace/workspace.policy';

/** Both surfaces consult the same validated rollout. No pilot IDs or storage keys leave this service. */
@Injectable()
export class DisputeActivation {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly cipher: WorkspaceCipher,
  ) {}

  status(): Promise<DisputeActivationStatus> {
    return this.transactions.run(async (tx) => (await this.rollout(tx)).status);
  }

  async accepts(tx: PrismaTx, requesterId: string): Promise<boolean> {
    const { status, eligible } = await this.rollout(tx);
    return status.privateStorage && eligible.has(requesterId);
  }

  private async rollout(tx: PrismaTx) {
    const values = await tx.platformSetting.findMany({
      where: { key: { in: [DISPUTE_INTAKE_SETTING, WORKSPACE_SETTING] } },
      select: { key: true, value: true },
    });
    const settings = new Map(values.map((row) => [row.key, row.value]));
    const intake = parseIntakePolicy(settings.get(DISPUTE_INTAKE_SETTING));
    const workspace = workspacePolicy(settings.get(WORKSPACE_SETTING));
    const participants = new Set(workspace?.enabled ? workspace.pilotUserIds : []);
    const eligible = new Set(
      intake?.enabled ? intake.pilotUserIds.filter((id) => participants.has(id)) : [],
    );
    let privateStorage = false;
    try {
      this.cipher.ready();
      privateStorage = true;
    } catch {
      // Invalid or absent configuration blocks new invitations. Existing tickets remain usable.
    }
    return {
      eligible,
      status: {
        intake: Boolean(intake?.enabled),
        workspace: Boolean(workspace?.enabled),
        sharedCohort: eligible.size > 0,
        privateStorage,
      },
    };
  }
}

@Module({
  providers: [DisputeActivation, WorkspaceCipher],
  exports: [DisputeActivation, WorkspaceCipher],
})
export class DisputeActivationModule {}
