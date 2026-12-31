import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ProgramSettings } from '@homeservicemarketplace/contracts';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { AdminProgramsController } from './programs.controller';
import { earnedRewards } from './program-engine';
import { claimCode, region, settingsEdit, sharedContact } from './program-rules';

const settings: ProgramSettings = {
  version: 1,
  foundersEnabled: true,
  referralsEnabled: true,
  ambassadorsEnabled: true,
  founderMonths: 3,
  founderLimit: 1000,
  planCode: 'pro',
  referralDays: 15,
  milestoneDays: 30,
  milestoneCount: 5,
  weeklyGoal: 10,
  ambassadorDays: 7,
};

describe('provider campaign controls', () => {
  it.each(['settings', 'appoint', 'edit', 'reject', 'decide', 'reconcile'] as const)(
    'protects %s with the primary-only guard',
    (method) => {
      expect(
        Reflect.getMetadata(GUARDS_METADATA, AdminProgramsController.prototype[method]),
      ).toContain(PrimaryAdminGuard);
    },
  );
  it('rejects unknown markets, untrusted reward data and invalid policy bounds', () => {
    expect(region.safeParse({ governorate: 'unknown', area: 'town' }).success).toBe(false);
    expect(claimCode.safeParse({ code: 'ABCDEF123456', days: 30 }).success).toBe(false);
    for (const item of [
      { planCode: 'basic' },
      { founderLimit: 0 },
      { milestoneCount: 0 },
      { ambassadorDays: -1 },
      { referralDays: 366 },
      { reason: ' ' },
    ])
      expect(settingsEdit.safeParse({ ...settings, reason: 'approved', ...item }).success).toBe(
        false,
      );
  });
  it('isolates the ambassador bonus and recurring milestone', () => {
    expect(earnedRewards(settings, 4, false)).toEqual([{ kind: 'REFERRAL', days: 15 }]);
    expect(earnedRewards(settings, 10, true)).toEqual([
      { kind: 'REFERRAL', days: 15 },
      { kind: 'AMBASSADOR', days: 7 },
      { kind: 'MILESTONE', days: 30, threshold: 10 },
    ]);
    expect(
      earnedRewards({ ...settings, ambassadorsEnabled: false, milestoneDays: 0 }, 5, true),
    ).toHaveLength(1);
  });
  it('recognizes the same Syrian contact after a profile is submitted', () => {
    const owner = { phoneNumber: null, user: { phoneNumber: '+963 955 123 456' } };
    expect(
      sharedContact(owner, { phoneNumber: null, providerProfile: { phoneNumber: '0955123456' } }),
    ).toBe(true);
    expect(sharedContact(owner, { phoneNumber: null, providerProfile: null })).toBe(false);
  });
});
