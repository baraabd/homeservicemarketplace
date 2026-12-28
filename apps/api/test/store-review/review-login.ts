import { randomBytes } from 'node:crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { MailPort } from '../../src/infrastructure/mail/mail.port';
import { VerificationTokenRepository } from '../../src/infrastructure/persistence/iam/verification-token.repository';
import { hashOtpCode } from '../../src/modules/iam/authentication/helpers/otp-codec';
import {
  OtpService,
  type OtpDeliveryBinding,
  type OtpPurpose,
} from '../../src/modules/iam/authentication/services/otp.service';
import { assertReviewer, readLoginCode, reviewers } from './isolation';

// This provider is registered by the separate, isolated test runner only.
// Credential verification, account locks, consumption, expiry and session issuance
// still run in the ordinary application. Never deliver codes or keep a mailbox.
export class DiscardReviewMail extends MailPort {
  override async send() {}
  override async dispatch() {}
}

@Injectable()
export class ReviewLoginCodes extends OtpService {
  constructor(
    repo: VerificationTokenRepository,
    private readonly settings: AppConfigService,
  ) {
    super(repo, settings);
  }

  private async code(
    tx: PrismaTx,
    id: string,
    purpose: OtpPurpose,
    delivery?: Partial<OtpDeliveryBinding>,
  ) {
    const person = reviewers.find(
      (entry) => entry.id === id && entry.email === delivery?.destination,
    );
    if (!person || purpose !== 'LOGIN_OTP' || delivery?.channel !== 'email')
      throw new ForbiddenException();
    await assertReviewer(tx, person);
    return readLoginCode(tx, person);
  }

  override async issue(
    id: string,
    purpose: OtpPurpose,
    tx?: PrismaTx,
    delivery?: OtpDeliveryBinding,
  ) {
    if (!tx) throw new ForbiddenException();
    const rawCode = await this.code(tx, id, purpose, delivery);
    const challengeId = randomBytes(24).toString('base64url');
    const tokenHash = await hashOtpCode(
      rawCode,
      challengeId,
      this.settings.get('JWT_ACCESS_SECRET'),
    );
    return super.issue(id, purpose, tx, delivery, { challengeId, rawCode, tokenHash });
  }

  override async resend(challengeId: string, tx?: PrismaTx) {
    if (!tx) throw new ForbiddenException();
    // The real resend performs the lock, expiry and attempt checks and charges the
    // persistent resend budget. The review code remains stable in the same transaction.
    const result = await super.resend(challengeId, tx);
    const rawCode = await this.code(tx, result.userId, result.purpose, result);
    const tokenHash = await hashOtpCode(
      rawCode,
      challengeId,
      this.settings.get('JWT_ACCESS_SECRET'),
    );
    await tx.verificationToken.update({ where: { challengeId }, data: { tokenHash } });
    return { ...result, rawCode };
  }
}
