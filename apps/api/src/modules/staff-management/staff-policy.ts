import { BadRequestException } from '@nestjs/common';
import {
  isStaffPhoneNumber,
  normalisePhoneNumber,
  STAFF_ROLES,
  validStaffRoles,
} from '@homeservicemarketplace/contracts';
import { z } from 'zod';

const invitationPeriod = 72 * 60 * 60 * 1000;
const roles = z.array(z.enum(STAFF_ROLES)).min(1).max(STAFF_ROLES.length).refine(validStaffRoles);
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M} .’'-]+$/u);
const reason = z
  .string()
  .trim()
  .min(3)
  .max(240)
  .refine((text) => !/[@<>\p{Cc}]|https?:|www\.|\p{N}{6,}/iu.test(text));
// Same canonical international format accepted by the login DTO.
const phoneNumber = z.string().max(48).transform(normalisePhoneNumber).refine(isStaffPhoneNumber);
const expiresAt = z.iso.datetime({ offset: true }).nullable().optional();
const change = { expectedVersion: z.int().positive(), reason };

export const inviteSchema = z.strictObject({
  firstName: name,
  lastName: name,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  phoneNumber: phoneNumber.optional(),
  expectedChannel: z.enum(['email', 'whatsapp']).optional(),
  roles,
  expiresAt,
  reason,
});

export const changeSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...change, action: z.literal('roles'), roles, expiresAt }),
  z.strictObject({ ...change, action: z.literal('restore'), expiresAt }),
  z.strictObject({ ...change, action: z.literal('add_phone'), phoneNumber }),
  z.strictObject({ ...change, action: z.literal('renew_invite'), expiresAt }),
  z.strictObject({ ...change, action: z.literal('revoke_sessions') }),
  z.strictObject({ ...change, action: z.literal('suspend') }),
]);

export function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_ERROR' });
  return result.data;
}

export function accessEnd(
  input: string | null | undefined,
  current: Date | null,
  now: Date,
): Date | null {
  const end = input === undefined ? current : input === null ? null : new Date(input);
  if (end && end <= now) throw new BadRequestException({ code: 'VALIDATION_ERROR' });
  return end;
}

export function invitationEnd(now: Date, expiresAt: Date | null): Date {
  const cutoff = new Date(now.getTime() + invitationPeriod);
  return expiresAt && expiresAt < cutoff ? expiresAt : cutoff;
}
