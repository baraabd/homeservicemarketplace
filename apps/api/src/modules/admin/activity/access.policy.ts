import { isValidEntityCode, normalizeEntityCode } from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../../shared/errors/app-error';
import { WORKSPACE_PERMISSIONS } from '../../disputes/workspace/workspace.policy';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';

const base = ['user:read:any'];
const messagePermissions = ['provider:messages:read', 'customer:messages:read'];
const review = [...base, WORKSPACE_PERMISSIONS.READ];
const note = [...review, WORKSPACE_PERMISSIONS.REQUEST_INFORMATION];
export const accessPermissions = {
  base,
  chat: [...base, ...messagePermissions],
  draft: [...base, 'request:drafts:read'],
  review,
  note,
  pin: [...note, ...messagePermissions],
  audit: [...base, 'audit:read'],
};

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const cursor = z.string().min(1).max(128).optional();
const grantId = z.uuid();
const open = z
  .strictObject({
    reason: z.enum(['DISPUTE', 'SUPPORT', 'SAFETY']),
    reference: z
      .string()
      .max(128)
      .transform((raw) => {
        const code = normalizeEntityCode(raw);
        return isValidEntityCode(code) ? code : raw;
      })
      .pipe(identifier),
  })
  .refine(
    ({ reason, reference }) =>
      reference.length >= 3 || (reason !== 'DISPUTE' && /^[1-9]\d?$/.test(reference)),
  );
export const accessInput = {
  open,
  identifier,
  chat: z.union([
    open,
    z.strictObject({
      grantId,
      cursor,
      query: z.string().trim().max(120).optional(),
    }),
  ]),
  draft: open.refine((value) => value.reason !== 'DISPUTE'),
  close: z.strictObject({ grantId }),
  note: z.strictObject({ body: z.string().trim().min(1).max(1000) }),
  pin: z.strictObject({
    conversationId: identifier,
    messageId: identifier,
    grantId,
    pinned: z.boolean(),
  }),
  audit: z.strictObject({ cursor }),
};

export function parseAccess<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  // Never echo raw private content or query text in validation errors.
  if (!result.success) throw new AppError('VALIDATION_ERROR', 'Invalid review request.', 400);
  return result.data;
}

export function inaccessible(): never {
  throw new AppError('NOT_FOUND', 'Review unavailable.', 404);
}
export function forbidden(): never {
  throw new AppError('FORBIDDEN', 'Review access denied.', 403);
}

export async function assertReviewer(tx: PrismaTx, actor: AuthenticatedUser, required: string[]) {
  if (!actor.id || !actor.sessionId || !actor.jti || !actor.roles.includes('admin')) forbidden();
  // Serialize against changes to the actor before re-reading their live grants.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "User" WHERE id = ${actor.id} FOR SHARE`);
  if (!(await hasCurrentAdminMembership(tx, actor.id, required))) forbidden();
  const now = new Date();
  if (
    actor.accessExpiresAtSeconds !== undefined &&
    actor.accessExpiresAtSeconds * 1000 <= now.getTime()
  )
    forbidden();
  const live = await tx.session.findFirst({
    where: {
      id: actor.sessionId,
      userId: actor.id,
      currentJti: actor.jti,
      revokedAt: null,
      expiresAt: { gt: now },
      user: { OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
    },
    select: { id: true },
  });
  if (!live) forbidden();
}

export async function reviewScope(tx: PrismaTx, actorId: string, id: string, write = false) {
  // Use the canonical intake/retention lock order for changes to private material.
  if (write) {
    const row = await tx.dispute.findUnique({ where: { id }, select: { bookingId: true } });
    if (!row) inaccessible();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Booking" WHERE id = ${row.bookingId} FOR UPDATE`);
    await tx.$queryRaw(
      Prisma.sql`SELECT "disputeId" FROM "DisputeWorkspace" WHERE "disputeId" = ${id} FOR UPDATE`,
    );
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Dispute" WHERE id = ${id} FOR UPDATE`);
  }
  const row = await tx.dispute.findFirst({
    where: {
      id,
      deletedAt: null,
      booking: {
        deletedAt: null,
        seeker: { deletedAt: null },
        request: { deletedAt: null },
        provider: {
          deletedAt: null,
          OR: [{ userId: null }, { user: { deletedAt: null } }],
        },
      },
    },
    select: {
      status: true,
      bookingId: true,
      openedById: true,
      booking: {
        select: {
          seekerUserId: true,
          request: { select: { seekerUserId: true } },
          provider: { select: { userId: true } },
        },
      },
      workspace: {
        select: {
          seekerUserId: true,
          providerUserId: true,
          state: true,
          assignedToUserId: true,
          privateTextErasedAt: true,
        },
      },
    },
  });
  if (!row) inaccessible();
  const { workspace: w, booking: b } = row;
  const parties = [
    b.seekerUserId,
    b.provider.userId,
    w?.seekerUserId,
    w?.providerUserId,
    row.openedById,
  ];
  if (
    parties.includes(actorId) ||
    w?.privateTextErasedAt ||
    b.request.seekerUserId !== b.seekerUserId
  )
    inaccessible();
  const active = row.status === 'OPEN' || row.status === 'IN_REVIEW';
  const canWrite =
    active &&
    (!w ||
      (w.assignedToUserId === actorId && (w.state === 'GATHERING' || w.state === 'PROPOSED'))) &&
    (await hasCurrentAdminMembership(tx, actorId, accessPermissions.note));
  if (write && !canWrite) forbidden();
  return { bookingId: row.bookingId, canWrite };
}

export async function roomScope(tx: PrismaTx, actorId: string, id: string) {
  const room = await tx.conversation.findFirst({
    where: {
      id,
      deletedAt: null,
      AND: [
        { OR: [{ bookingId: { not: null } }, { messages: { some: { deletedAt: null } } }] },
        { OR: [{ requestId: null }, { request: { deletedAt: null } }] },
        {
          OR: [{ bookingId: null }, { booking: { deletedAt: null, request: { deletedAt: null } } }],
        },
      ],
    },
    select: {
      bookingId: true,
      request: { select: { id: true, seekerUserId: true } },
      booking: {
        select: {
          requestId: true,
          request: { select: { seekerUserId: true } },
          seekerUserId: true,
          providerId: true,
        },
      },
      participants: {
        select: {
          role: true,
          userId: true,
          providerProfileId: true,
          provider: { select: { userId: true, deletedAt: true } },
          user: { select: { deletedAt: true } },
        },
        take: 3,
      },
    },
  });
  if (!room || room.participants.length !== 2) inaccessible();
  const seeker = room.participants.find((p) => p.role === 'SEEKER');
  const pro = room.participants.find((p) => p.role === 'PROVIDER');
  const booking = room.booking;
  if (
    !seeker?.userId ||
    !pro?.userId ||
    seeker.user?.deletedAt ||
    pro.user?.deletedAt ||
    seeker.userId === pro.userId ||
    [seeker.userId, pro.userId].includes(actorId) ||
    !pro.providerProfileId ||
    pro.provider?.deletedAt ||
    pro.provider?.userId !== pro.userId ||
    (!room.request && !booking) ||
    (room.request && room.request.seekerUserId !== seeker.userId) ||
    (booking &&
      (booking.providerId !== pro.providerProfileId ||
        booking.seekerUserId !== seeker.userId ||
        booking.request.seekerUserId !== seeker.userId ||
        (room.request && booking.requestId !== room.request.id)))
  )
    inaccessible();
  return { bookingId: room.bookingId, parties: [seeker.userId, pro.userId] };
}
