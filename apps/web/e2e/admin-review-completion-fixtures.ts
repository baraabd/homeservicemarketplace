import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect } from '@playwright/test';
import {
  addPortfolioPhoto,
  approveCategoriesFor,
  completeDraft,
  registerProvider,
} from './real-api';
import { supplyEvidence, waitForEvidenceClean } from './phase3-activation';

/** Reproduce an existing accepted profile that predates immutable onboarding
 * submissions. Only a newly registered synthetic account is changed here.
 * Every review, reminder, correction and area decision after setup uses the
 * running API or browser; no decision under test is manufactured with SQL. */
export async function legacyReviewProvider() {
  const account = await registerProvider();
  await completeDraft(account, { skip: ['EXPERIENCE'] });
  await approveCategoriesFor(account);
  const portfolioIds: string[] = [];
  for (let index = 1; index <= 3; index++) {
    portfolioIds.push(await addPortfolioPhoto(account.jar, `Synthetic work sample ${index}`));
  }
  const evidence = await supplyEvidence(account, 'synthetic-legacy-identity.png');
  await waitForEvidenceClean(account);
  expect(account.email).toMatch(/^v2e2e-.*@itest\.local$/);
  if (!process.env.DATABASE_URL)
    throw new Error('Legacy review acceptance requires its disposable DATABASE_URL');
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query('BEGIN');
    const updated = await db.query(
      `UPDATE "ProviderProfile" p SET status = 'ACTIVE', "onboardingState" = 'ACCEPTED',
        "standingState" = 'GOOD', "verificationState" = 'UNVERIFIED', verified = FALSE
       WHERE p.id = $1 AND EXISTS (SELECT 1 FROM "User" u WHERE u.id = p."userId" AND u.email = $2)
         AND NOT EXISTS (SELECT 1 FROM "ProviderOnboardingSubmission" s WHERE s."providerProfileId" = p.id)
       RETURNING p.id`,
      [account.profileId, account.email],
    );
    expect(updated.rowCount, 'fixture must affect only its newly registered legacy profile').toBe(
      1,
    );
    await db.query(
      `INSERT INTO "ProviderWorkAccessGrant" (id, "providerProfileId", status, reason, source, "grantedAt", "expiresAt", "createdAt", "updatedAt")
       VALUES ($1, $2, 'ACTIVE', 'SYNTHETIC_LEGACY_REVIEW_FIXTURE', 'LEGACY_BACKFILL', NOW() - INTERVAL '1 minute', NOW() + INTERVAL '1 day', NOW(), NOW())`,
      [`legacy-review-${randomUUID()}`, account.profileId],
    );
    // Older CLEAN media did not always record a detected MIME. Real bytes and
    // scan verdict stay intact: the private stream must identify them safely.
    const mime = await db.query(
      `UPDATE "MediaAsset" a SET "detectedMimeType" = NULL
       WHERE a.id = (SELECT d."mediaAssetId" FROM "VerificationDocument" d JOIN "VerificationCase" c ON c.id = d."caseId"
         WHERE d.id = $1 AND c."providerProfileId" = $2) AND a."scanState" = 'CLEAN'`,
      [evidence.documentId, account.profileId],
    );
    expect(mime.rowCount).toBe(1);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
  return { account, portfolioIds, evidence };
}
