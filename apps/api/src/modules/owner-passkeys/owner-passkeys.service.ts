import { randomBytes } from 'node:crypto';
import type { OwnerPasskey, PrismaTx } from '@homeservicemarketplace/database';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { assertPrimaryAdmin } from '../iam/authorization/primary-admin';
import {
  authenticationOptions,
  proofInput,
  registerCredential,
  registerInput,
  registrationOptions,
  verifyCredential,
} from './ceremonies';
import {
  APPROVAL_MS,
  CEREMONY_MS,
  ENROLLMENT_MS,
  MAX_KEYS,
  REGISTER_ACTION,
  approvedKeySet,
  bindDecision,
  digest,
  invalid,
  limitReached,
  reauthenticate,
  relyingParty,
  type OwnerRequest,
} from './passkey-context';

type Scope = {
  tx: PrismaTx;
  userId: string;
  sessionId: string;
  keys: OwnerPasskey[];
  keySet: string;
  recent: boolean;
};

function keySetFor(keys: OwnerPasskey[]) {
  return digest(JSON.stringify(keys.map(({ id }) => id).sort()));
}

@Injectable()
export class OwnerPasskeysService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /** Serialize changes and challenge consumption across replicas. No lock is
   * held while the user is responding to a browser prompt. */
  private async locked<T>(req: OwnerRequest, run: (scope: Scope) => Promise<T>): Promise<T> {
    const { id: userId, sessionId, jti } = req.user;
    const result = await this.db.client.$transaction(async (tx) => {
      await lockAuthAccount(tx, userId);
      await assertPrimaryAdmin(userId, tx, this.config);
      const session = await tx.session.findFirst({
        where: {
          id: sessionId,
          userId,
          currentJti: jti,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          clientKind: 'WEB',
        },
        select: { createdAt: true, parentJti: true },
      });
      if (!session) throw invalid();
      const keys = await tx.ownerPasskey.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      });
      // Token rotation does not count as a new OTP sign-in.
      const recent =
        session.parentJti === null && session.createdAt.getTime() > Date.now() - ENROLLMENT_MS;
      try {
        return await run({ tx, userId, sessionId, keys, keySet: keySetFor(keys), recent });
      } catch (error) {
        // Commit a newly issued challenge, or consume a failed attempt even
        // when the response is a 4xx. Unexpected failures still roll back.
        if (!(error instanceof AppError) || !error.code.startsWith('OWNER_PASSKEY_')) throw error;
        if (error.code !== 'OWNER_PASSKEY_REQUIRED') {
          await tx.auditEvent.create({
            data: { userId, type: 'OWNER_PASSKEY_DENIED', metadata: { reason: error.code } },
          });
        }
        return error;
      }
    });
    if (result instanceof AppError) throw result;
    return result;
  }

  status(req: OwnerRequest) {
    relyingParty(this.config, req);
    return this.locked(req, async ({ keys, recent }) => ({
      required: this.config.isProduction || keys.length > 0,
      canRegisterFirst: keys.length === 0 && recent,
      keys: keys.map(({ id, name, createdAt, lastUsedAt }) => ({
        id,
        name,
        createdAt,
        lastUsedAt,
      })),
    }));
  }

  async authorize(req: OwnerRequest, action: string) {
    // Existing disposable sandboxes without a registered owner device retain
    // their OTP-only setup. Staging and production always require enrollment.
    if (
      !this.config.isProduction &&
      action !== REGISTER_ACTION &&
      !req.header('x-owner-approval') &&
      !(await this.db.client.ownerPasskey.count({ where: { userId: req.user.id } }))
    )
      return;
    const site = relyingParty(this.config, req);
    await this.locked(req, async ({ tx, userId, sessionId, keys, keySet, recent }) => {
      const approval = req.header('x-owner-approval');
      if (!keys.length) {
        if (approval) throw invalid();
        if (action !== REGISTER_ACTION)
          throw new AppError('OWNER_PASSKEY_SETUP_REQUIRED', 'Register a passkey first.', 403);
        if (!recent) throw reauthenticate();
        req[approvedKeySet] = keySet;
        return;
      }
      const binding = bindDecision(req, action, this.config);
      if (approval !== undefined) {
        if (!/^[\w-]{43}$/u.test(approval)) throw invalid();
        const proof = await tx.ownerPasskeyChallenge.findFirst({
          where: { userId, sessionId, purpose: 'APPROVED', proofHash: digest(approval) },
        });
        if (!proof) throw invalid();
        await tx.ownerPasskeyChallenge.delete({ where: { id: proof.id } });
        if (
          proof.keySet !== keySet ||
          proof.binding !== binding ||
          proof.action !== action ||
          proof.expiresAt <= new Date()
        )
          throw invalid();
        await tx.auditEvent.create({
          data: { userId, type: 'OWNER_DECISION_AUTHORIZED', metadata: { action } },
        });
        req[approvedKeySet] = keySet;
        return;
      }
      await tx.ownerPasskeyChallenge.deleteMany({ where: { expiresAt: { lte: new Date() } } });
      const options = await authenticationOptions(site, keys);
      const challenge = await tx.ownerPasskeyChallenge.create({
        data: {
          userId,
          sessionId,
          keySet,
          action,
          binding,
          purpose: 'AUTHORIZE',
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + CEREMONY_MS),
        },
      });
      throw new AppError('OWNER_PASSKEY_REQUIRED', 'Verify this decision.', 409, {
        challengeId: challenge.id,
        options,
        action,
      });
    });
  }

  registration(req: OwnerRequest) {
    const input = registerInput.safeParse(req.body);
    if (!input.success) throw new AppError('VALIDATION_ERROR', 'Invalid name.', 400);
    const site = relyingParty(this.config, req);
    return this.locked(req, async ({ tx, userId, sessionId, keys, keySet, recent }) => {
      if (req[approvedKeySet] !== keySet) throw invalid();
      if (keys.length === 0 && !recent) throw reauthenticate();
      if (keys.length >= MAX_KEYS) throw limitReached();
      const options = await registrationOptions(site, userId, keys);
      // At most one active registration per owner. A new enrollment, removal
      // or interrupted first setup cannot silently add another key later.
      await tx.ownerPasskeyChallenge.deleteMany({ where: { userId, purpose: 'REGISTER' } });
      const row = await tx.ownerPasskeyChallenge.create({
        data: {
          userId,
          sessionId,
          keySet,
          purpose: 'REGISTER',
          name: input.data.name,
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + CEREMONY_MS),
        },
      });
      return { challengeId: row.id, options };
    });
  }

  private async takeChallenge(scope: Scope, id: string, purpose: 'AUTHORIZE' | 'REGISTER') {
    const { tx, userId, sessionId, keySet } = scope;
    const row = await tx.ownerPasskeyChallenge.findFirst({
      where: { id, userId, sessionId, purpose },
    });
    if (!row) throw invalid();
    await tx.ownerPasskeyChallenge.delete({ where: { id } });
    if (row.keySet !== keySet || row.expiresAt <= new Date()) throw invalid();
    return row;
  }

  finishRegistration(req: OwnerRequest) {
    const site = relyingParty(this.config, req);
    return this.locked(req, async (scope) => {
      const { tx, userId, keys, recent } = scope;
      const input = proofInput.safeParse(req.body);
      if (!input.success) throw invalid();
      const row = await this.takeChallenge(scope, input.data.challengeId, 'REGISTER');
      if (!row.name) throw invalid();
      if (!keys.length && !recent) throw reauthenticate();
      if (keys.length >= MAX_KEYS) throw limitReached();
      const key = await registerCredential(site, row.challenge, input.data.response);
      if (
        !key ||
        (await tx.ownerPasskey.findUnique({
          where: { credentialId: key.id },
          select: { id: true },
        }))
      )
        throw invalid();
      await tx.ownerPasskey.create({
        data: {
          userId,
          name: row.name,
          credentialId: key.id,
          publicKey: new Uint8Array(key.publicKey),
          counter: key.counter,
        },
      });
      await tx.ownerPasskeyChallenge.deleteMany({ where: { userId } });
      await tx.auditEvent.create({
        data: { userId, type: 'OWNER_PASSKEY_REGISTERED', metadata: { count: keys.length + 1 } },
      });
      return { ok: true };
    });
  }

  verify(req: OwnerRequest) {
    const site = relyingParty(this.config, req);
    return this.locked(req, async (scope) => {
      const { tx, userId, keys } = scope;
      const input = proofInput.safeParse(req.body);
      if (!input.success) throw invalid();
      const row = await this.takeChallenge(scope, input.data.challengeId, 'AUTHORIZE');
      const verified = await verifyCredential(site, keys, row.challenge, input.data.response);
      if (!verified || !row.action || !row.binding) throw invalid();
      await tx.ownerPasskey.update({
        where: { id: verified.id },
        data: { counter: verified.counter, lastUsedAt: new Date() },
      });
      const approval = randomBytes(32).toString('base64url');
      await tx.ownerPasskeyChallenge.create({
        data: {
          ...row,
          purpose: 'APPROVED',
          proofHash: digest(approval),
          expiresAt: new Date(Date.now() + APPROVAL_MS),
        },
      });
      await tx.auditEvent.create({
        data: { userId, type: 'OWNER_PASSKEY_VERIFIED', metadata: { action: row.action } },
      });
      return { approval };
    });
  }

  remove(req: OwnerRequest, id: string) {
    return this.locked(req, async ({ tx, userId, keys, keySet }) => {
      if (req[approvedKeySet] !== keySet || !keys.some((key) => key.id === id)) throw invalid();
      if (keys.length <= 1)
        throw new AppError('OWNER_PASSKEY_LAST', 'Last key cannot be removed.', 409);
      await tx.ownerPasskey.delete({ where: { id } });
      await tx.ownerPasskeyChallenge.deleteMany({ where: { userId } });
      await tx.auditEvent.create({
        data: { userId, type: 'OWNER_PASSKEY_REMOVED', metadata: { count: keys.length - 1 } },
      });
      return { ok: true };
    });
  }
}
