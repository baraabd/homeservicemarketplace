import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '@homeservicemarketplace/database';
import { SubmitProviderProfileCorrectionDto } from './profile-correction.dto';
import {
  assertProfileCorrectionWriteAllowed,
  isProfileCorrectionConcurrencyConflict,
  profileCorrectionReviewTab,
  validateCorrectionFields,
  validateCorrectionValues,
} from './profile-correction.policy';

const now = new Date('2026-12-06T09:00:00Z');
const experience = ['yearsOfExperience', 'professionSince'] as const;

describe('post-acceptance profile correction boundaries', () => {
  it('routes correction notifications to the first relevant dossier section', () => {
    expect(
      profileCorrectionReviewTab(['displayName', 'yearsOfExperience', 'professionSince']),
    ).toBe('BASICS_IDENTITY');
    expect(profileCorrectionReviewTab(['bio', 'yearsOfExperience', 'professionSince'])).toBe(
      'SERVICES_EXPERIENCE',
    );
    expect(profileCorrectionReviewTab(['headline', 'bio'])).toBe('PORTFOLIO');
  });
  it('classifies only retryable raw lock failures as concurrency conflicts', () => {
    const raw = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('Synthetic database error', {
        code: 'P2010',
        clientVersion: '6.12.0',
        meta: { code },
      });
    expect(isProfileCorrectionConcurrencyConflict(raw('40001'))).toBe(true);
    expect(isProfileCorrectionConcurrencyConflict(raw('40P01'))).toBe(true);
    expect(isProfileCorrectionConcurrencyConflict(raw('42P01'))).toBe(false);
    expect(isProfileCorrectionConcurrencyConflict(new Error('could not serialize'))).toBe(false);
  });
  it.each([
    ['serviceAreaCity'],
    ['status'],
    ['verificationState'],
    ['yearsOfExperience'],
    ['bio', 'bio'],
  ])('refuses unsupported or incomplete targets %j', (...fields) => {
    expect(() => validateCorrectionFields(fields)).toThrow();
  });

  it('permits career breaks but rejects future, impossible and inconsistent dates', () => {
    expect(
      validateCorrectionValues(
        [...experience],
        { yearsOfExperience: 3, professionSince: '2016-12-06' },
        now,
      ),
    ).toEqual({ yearsOfExperience: 3, professionSince: '2016-12-06' });
    for (const values of [
      { yearsOfExperience: null, professionSince: null },
      { yearsOfExperience: 3, professionSince: '2025-12-06' },
      { yearsOfExperience: 0, professionSince: '2027-01-01' },
      { yearsOfExperience: null, professionSince: '2026-02-31' },
      { yearsOfExperience: -1, professionSince: null },
      { yearsOfExperience: 81, professionSince: null },
    ])
      expect(() => validateCorrectionValues([...experience], values, now)).toThrow();
  });

  it('accepts numeric-only and date-only experience without requiring invented dates', () => {
    expect(
      validateCorrectionValues(
        [...experience],
        { yearsOfExperience: 4, professionSince: null },
        now,
      ).yearsOfExperience,
    ).toBe(4);
    expect(
      validateCorrectionValues(
        [...experience],
        { yearsOfExperience: null, professionSince: '2016-12-06' },
        now,
      ).professionSince,
    ).toBe('2016-12-06');
  });

  it('validates exactly the requested fields, including DTO instances with undefined declarations', async () => {
    const dto = plainToInstance(SubmitProviderProfileCorrectionDto, {
      expectedRevision: 'a'.repeat(64),
      idempotencyKey: 'example-key',
      values: { bio: '  Updated biography  ' },
    });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    expect(validateCorrectionValues(['bio'], dto.values, now)).toEqual({
      bio: 'Updated biography',
    });
    expect(() =>
      validateCorrectionValues(['bio'], { bio: 'Updated', headline: 'Unrequested' }, now),
    ).toThrow();
    expect(() =>
      validateCorrectionValues(['bio'], { bio: 'Updated', status: 'ACTIVE' }, now),
    ).toThrow();
    expect(() => validateCorrectionValues(['displayName'], { displayName: null }, now)).toThrow();
    expect(() => validateCorrectionValues(['displayName'], { displayName: '   ' }, now)).toThrow();
  });

  it('blocks direct editing of requested fields while allowing unrelated or unchanged values', async () => {
    const db = {
      providerProfileCorrection: { findFirst: jest.fn().mockResolvedValue({ id: 'correction-1' }) },
    };
    await expect(
      assertProfileCorrectionWriteAllowed(db as never, 'profile-1', { bio: 'new' }, { bio: 'old' }),
    ).rejects.toMatchObject({
      status: 409,
      details: { reason: 'PROFILE_CORRECTION_REQUIRES_APPROVAL' },
    });
    expect(db.providerProfileCorrection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ fields: { hasSome: ['bio'] } }),
      }),
    );
    db.providerProfileCorrection.findFirst.mockClear();
    await expect(
      assertProfileCorrectionWriteAllowed(db as never, 'profile-1', { bio: 'old' }, { bio: 'old' }),
    ).resolves.toBeUndefined();
    expect(db.providerProfileCorrection.findFirst).not.toHaveBeenCalled();
    db.providerProfileCorrection.findFirst.mockResolvedValue(null);
    await expect(
      assertProfileCorrectionWriteAllowed(
        db as never,
        'profile-1',
        { headline: 'new' },
        { headline: 'old' },
      ),
    ).resolves.toBeUndefined();
  });

  it('compares the persisted UTC instant so date prefixes and ISO offsets cannot bypass review', async () => {
    const db = {
      providerProfileCorrection: { findFirst: jest.fn().mockResolvedValue({ id: 'correction-1' }) },
    };
    const current = { professionSince: new Date('2020-01-01T00:00:00.000Z') };
    for (const professionSince of ['2020-01-01T23:59:59-12:00', '2020-01-01T12:00:00.000Z']) {
      await expect(
        assertProfileCorrectionWriteAllowed(db as never, 'profile-1', { professionSince }, current),
      ).rejects.toMatchObject({
        status: 409,
        details: { reason: 'PROFILE_CORRECTION_REQUIRES_APPROVAL' },
      });
    }
    expect(db.providerProfileCorrection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ fields: { hasSome: ['professionSince'] } }),
      }),
    );
    db.providerProfileCorrection.findFirst.mockClear();
    for (const professionSince of ['2020-01-01', '2019-12-31T12:00:00-12:00']) {
      await expect(
        assertProfileCorrectionWriteAllowed(db as never, 'profile-1', { professionSince }, current),
      ).resolves.toBeUndefined();
    }
    expect(db.providerProfileCorrection.findFirst).not.toHaveBeenCalled();
  });
});
