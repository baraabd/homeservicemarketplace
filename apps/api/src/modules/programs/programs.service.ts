import { Injectable } from '@nestjs/common';
import type { ProgramSettings } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { assertPrimaryAdmin, hasPrimaryAdminAccess } from '../iam/authorization/primary-admin';
import { lockAnnualProvider, readAnnualPlan } from '../annual-plans/annual-plan-resolver';
import { ProgramEngine, verifyEvidence } from './program-engine';
import { offer, myPrograms, report } from './program-queries';
import {
  ambassadorEdit,
  appointment,
  audit,
  claimCode,
  decision,
  eligible,
  idSchema,
  lockedSettings,
  parse,
  region,
  review,
  sharedContact,
  settingsEdit,
  unavailable,
  WEEK,
} from './program-rules';
import { rewardTerm } from './reward-term';

@Injectable()
export class ProgramsService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
    private readonly engine: ProgramEngine,
  ) {}
  offer() {
    return offer(this.db.client);
  }
  mine(userId: string) {
    return myPrograms(this.db.client, userId, new Date());
  }
  async report(actor: string, input: unknown) {
    return report(
      this.db.client,
      input,
      await hasPrimaryAdminAccess(actor, this.db.client, this.config),
      new Date(),
    );
  }

  private async write(
    actor: string | null,
    change: (tx: PrismaTx, settings: ProgramSettings, now: Date) => Promise<void>,
  ) {
    await this.db.client.$transaction(
      async (tx) => {
        const settings = await lockedSettings(tx);
        if (actor) {
          await tx.$queryRaw`SELECT id FROM "User" WHERE id=${actor} FOR UPDATE`;
          await assertPrimaryAdmin(actor, tx, this.config);
        }
        await change(tx, settings, new Date());
      },
      { timeout: 10000 },
    );
    return { ok: true };
  }

  claim(userId: string, input: unknown) {
    const { code } = parse(claimCode, input);
    return this.write(null, async (tx, settings, now) => {
      if (!settings.referralsEnabled) throw unavailable();
      const invitation = await tx.programCode.findFirst({
        where: { OR: [{ publicCode: code }, { code }], providerProfile: eligible(now) },
        include: {
          providerProfile: {
            select: { userId: true, phoneNumber: true, user: { select: { phoneNumber: true } } },
          },
        },
      });
      if (!invitation || invitation.providerProfile.userId === userId) throw unavailable();
      const account = await tx.user.findFirst({
        where: {
          id: userId,
          deletedAt: null,
          isActive: true,
          status: 'ACTIVE',
          providerRoleRevokedAt: null,
          createdAt: { gte: new Date(now.valueOf() - WEEK) },
        },
        select: {
          phoneNumber: true,
          programInvitation: true,
          providerProfile: { select: { reviewedAt: true, status: true, phoneNumber: true } },
        },
      });
      if (!account) throw unavailable();
      if (account.programInvitation) {
        if (
          account.programInvitation.providerProfileId === invitation.providerProfileId &&
          account.programInvitation.status !== 'REJECTED'
        )
          return;
        throw unavailable();
      }
      if (
        account.providerProfile?.reviewedAt ||
        (account.providerProfile &&
          !['DRAFT', 'PENDING_REVIEW'].includes(account.providerProfile.status))
      )
        throw unavailable();
      if (sharedContact(invitation.providerProfile, account)) throw unavailable();
      const row = await tx.programReferral.create({
        data: { providerProfileId: invitation.providerProfileId, invitedUserId: userId },
      });
      await audit(tx, userId, 'referral.accepted', { referralId: row.id });
    });
  }

  apply(userId: string, input: unknown) {
    const data = parse(region, input);
    return this.write(null, async (tx, settings, now) => {
      if (!settings.ambassadorsEnabled) throw unavailable();
      const member = await tx.providerProfile.findFirst({
        where: { ...eligible(now), userId, programAmbassador: null },
        select: { id: true },
      });
      if (!member) throw unavailable();
      const row = await tx.programAmbassador.create({
        data: { ...data, providerProfileId: member.id },
      });
      await audit(tx, userId, 'ambassador.applied', { ambassadorId: row.id });
    });
  }

  settings(actor: string, input: unknown) {
    const { reason, version, ...data } = parse(settingsEdit, input);
    return this.write(actor, async (tx, previous) => {
      if (
        previous.version !== version ||
        data.founderLimit < (await tx.programReward.count({ where: { kind: 'FOUNDER' } }))
      )
        throw unavailable();
      if (
        (data.foundersEnabled || data.referralsEnabled) &&
        !(await readAnnualPlan(tx, data.planCode)).isActive
      )
        throw unavailable();
      await tx.programSettings.update({
        where: { id: 1 },
        data: { ...data, version: version + 1 },
      });
      await audit(tx, actor, 'settings.updated', {
        reason,
        before: { ...previous },
        after: { ...data, version: version + 1 },
      });
    });
  }

  appoint(actor: string, input: unknown) {
    const data = parse(appointment, input);
    return this.write(actor, async (tx, settings, now) => {
      const provider = await tx.providerProfile.findFirst({
        where: { ...eligible(now), id: data.providerProfileId, programAmbassador: null },
        select: { userId: true },
      });
      if (!settings.ambassadorsEnabled || !provider || provider.userId === actor)
        throw unavailable();
      const row = await tx.programAmbassador.create({
        data: { ...data, status: 'ACTIVE', activatedAt: now },
      });
      await audit(tx, actor, 'ambassador.appointed', { ambassadorId: row.id, ...data });
    });
  }

  editAmbassador(actor: string, key: string, input: unknown) {
    const id = parse(idSchema, key);
    const data = parse(ambassadorEdit, input);
    return this.write(actor, async (tx, settings, now) => {
      const row = await tx.programAmbassador.findUnique({
        where: { id },
        include: { providerProfile: { select: { userId: true } } },
      });
      if (!row || row.providerProfile.userId === actor) throw unavailable();
      if (
        data.status === 'ACTIVE' &&
        (!settings.ambassadorsEnabled ||
          !(await tx.providerProfile.findFirst({
            where: { ...eligible(now), id: row.providerProfileId },
            select: { id: true },
          })))
      )
        throw unavailable();
      await tx.programAmbassador.update({
        where: { id },
        data: { ...data, activatedAt: data.status === 'ACTIVE' ? (row.activatedAt ?? now) : null },
      });
      await audit(tx, actor, 'ambassador.updated', {
        ambassadorId: id,
        previous: row.status,
        ...data,
      });
    });
  }

  reject(actor: string, key: string, input: unknown) {
    const id = parse(idSchema, key);
    const { reason } = parse(review, input);
    return this.write(actor, async (tx, _settings, now) => {
      const row = await tx.programReferral.findUnique({
        where: { id },
        include: { providerProfile: { select: { userId: true } } },
      });
      if (
        !row ||
        row.status === 'REJECTED' ||
        [row.invitedUserId, row.providerProfile.userId].includes(actor)
      )
        throw unavailable();
      const { providerProfileId } = row;
      await lockAnnualProvider(tx, providerProfileId);
      await tx.programReferral.update({ where: { id }, data: { status: 'REJECTED', reason } });
      const remaining = await tx.programReferral.count({
        where: { providerProfileId, status: 'QUALIFIED' },
      });
      const revoked = await tx.programReward.updateMany({
        where: {
          providerProfileId,
          status: { not: 'REVOKED' },
          OR: [
            { referralId: id, kind: { not: 'MILESTONE' } },
            { kind: 'MILESTONE', threshold: { gt: remaining } },
          ],
        },
        data: { status: 'REVOKED', reason, revokedAt: now },
      });
      await audit(tx, actor, 'referral.rejected', {
        referralId: id,
        reason,
        revoked: revoked.count,
      });
    });
  }

  decide(actor: string, key: string, input: unknown) {
    const id = parse(idSchema, key);
    const { reason, status } = parse(decision, input);
    return this.write(actor, async (tx, settings, now) => {
      const row = await tx.programReward.findUnique({
        where: { id },
        include: {
          providerProfile: { select: { userId: true } },
          referral: { select: { invitedUserId: true } },
        },
      });
      if (
        !row ||
        row.status === 'REVOKED' ||
        actor === row.providerProfile.userId ||
        actor === row.referral?.invitedUserId
      )
        throw unavailable();
      const { providerProfileId } = row;
      if (status === 'REVOKED') {
        await lockAnnualProvider(tx, providerProfileId);
        await tx.programReward.update({ where: { id }, data: { status, reason, revokedAt: now } });
      } else {
        if (!settings.referralsEnabled || row.status !== 'PENDING' || row.kind === 'FOUNDER')
          throw unavailable();
        if (
          row.kind === 'AMBASSADOR' &&
          (!settings.ambassadorsEnabled ||
            !(await tx.programAmbassador.findFirst({
              where: { providerProfileId, status: 'ACTIVE' },
            })))
        )
          throw unavailable();
        const term = await rewardTerm(tx, providerProfileId, row.planCode, row.days, now);
        await verifyEvidence(tx, row, now);
        await tx.programReward.update({
          where: { id },
          data: { ...term, status, reason, grantedAt: now },
        });
      }
      await audit(tx, actor, 'reward.' + status.toLowerCase(), {
        rewardId: id,
        providerProfileId,
        reason,
        kind: row.kind,
        days: row.days,
      });
    });
  }

  async reconcile(actor: string, input: unknown) {
    const { reason } = parse(review, input);
    await this.write(actor, async (tx) => audit(tx, actor, 'reconciliation.requested', { reason }));
    await this.engine.run();
    return { ok: true };
  }
}
