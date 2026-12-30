import type { PrismaClient, ProviderType, VerificationDocumentKind } from '../generated/prisma';
import { initBamrakMarkets, SUPPORTED_MARKETS_KEY } from './market-init';
import { initServiceCatalog } from './service-catalog-init';

// The first screen can precede both country and provider type selection.
// A business has a more specific policy. Neither policy grants work access.
const IDENTITY_POLICIES = [
  {
    version: '2026.12-bamrak-identity-v1',
    providerType: null,
    documents: ['INDIVIDUAL_IDENTITY'],
  },
  {
    version: '2026.12-bamrak-business-v1',
    providerType: 'BUSINESS',
    documents: ['AUTHORIZED_REPRESENTATIVE_IDENTITY', 'BUSINESS_REGISTRATION'],
  },
] satisfies {
  version: string;
  providerType: ProviderType | null;
  documents: VerificationDocumentKind[];
}[];

async function initializeIdentityPolicies(db: PrismaClient) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      await tx.$executeRaw`LOCK TABLE "VerificationRequirementPolicy" IN SHARE ROW EXCLUSIVE MODE`;
      // Even a scheduled or retired version means the operator has taken control.
      // Re-deploying must never fill a deliberately withdrawn scope.
      if (await tx.verificationRequirementPolicy.findFirst({ select: { id: true } })) {
        return 'PRESERVED';
      }

      const limits = await tx.platformSetting.findMany({
        where: {
          key: {
            in: [
              'verification_policy_max_documents',
              'verification_evidence_max_documents_per_case',
            ],
          },
        },
        select: { value: true },
      });
      if (limits.some(({ value }) => typeof value !== 'number' || value < 2)) {
        throw new Error('Configured verification limits do not allow the business documents.');
      }

      for (const { version, providerType, documents } of IDENTITY_POLICIES) {
        await tx.verificationRequirementPolicy.create({
          data: { version, providerType, requirements: { documents, verificationRequired: true } },
        });
        await tx.auditEvent.create({
          data: {
            type: 'VERIFICATION_POLICY_PUBLISHED',
            metadata: { policyVersion: version, actorSystem: 'deployment:bamrak-identity-init' },
          },
        });
      }
      return 'CREATED';
    },
    { isolationLevel: 'ReadCommitted' },
  );
}

// Explicit deployment settings only. Other environments retain their own
// operator-managed catalogs, markets and verification policy.
export async function initializeOnboarding(db: PrismaClient, env: NodeJS.ProcessEnv) {
  const markets = env.BAMRAK_ONBOARDING_MARKETS?.trim();
  const identity = env.BAMRAK_IDENTITY_POLICY?.trim();
  const catalog = env.BAMRAK_SERVICE_CATALOG?.trim();
  if (!markets && !identity && !catalog) return;
  if (identity && identity !== 'identity-v1') throw new Error('Unknown BAMRAK_IDENTITY_POLICY');
  if (catalog && catalog !== 'if-empty') throw new Error('Unknown BAMRAK_SERVICE_CATALOG');
  if (markets) {
    const summary = await initBamrakMarkets(db, markets.split(','));
    console.log(JSON.stringify({ step: 'onboarding-markets', ...summary }));
  }
  if (identity) {
    const outcome = await initializeIdentityPolicies(db);
    console.log(JSON.stringify({ step: 'onboarding-identity', outcome }));
  }
  if (catalog) {
    const result = await initServiceCatalog(db, { apply: true, onlyIfEmpty: true });
    if (result.blocked) throw new Error('Service catalog initialization failed.');
    console.log(JSON.stringify({ step: 'onboarding-catalog', created: result.plan.length }));
  }

  // Readiness for the first screen, where a new applicant has no scope yet.
  // Never publish over an administrator's narrower or retired policy.
  const now = new Date();
  const registry = await db.platformSetting.findUnique({
    where: { key: SUPPORTED_MARKETS_KEY },
    select: { value: true },
  });
  const globalPolicy = await db.verificationRequirementPolicy.findFirst({
    where: {
      country: null,
      categoryId: null,
      providerType: null,
      publishedAt: { lte: now },
      OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
    },
    select: { id: true },
  });
  if (!Array.isArray(registry?.value) || !registry.value.length) {
    console.warn(
      JSON.stringify({ step: 'onboarding-preflight', warning: 'CHECK_MARKET_REGISTRY' }),
    );
  }
  if (!globalPolicy) {
    console.warn(
      JSON.stringify({ step: 'onboarding-preflight', warning: 'CHECK_FIRST_STEP_POLICY' }),
    );
  }
}
