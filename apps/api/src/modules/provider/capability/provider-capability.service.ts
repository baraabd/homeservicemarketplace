import { Injectable } from '@nestjs/common';
import {
  ProviderCapability,
  ProviderCapabilityDenialReason,
  ProviderNextAction,
  type ProviderCapabilitiesResponse,
  type ProviderCapabilityDecision,
} from '@homeservicemarketplace/contracts';

import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';

import { AppConfigService } from '../../../config/app-config.service';
import {
  liveGrantWhere,
  type ProfileAccountFacts,
} from '../../../infrastructure/persistence/provider/provider-capability.query';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';

// Sprint 7 — THE decision point for "what may this provider do".
// docs/adr/0005 (the axes) · docs/adr/0006 (why one service)
//
// Nothing else is allowed to answer this question. Guards, controllers, and
// the web app all resolve here, so `/v1/provider/*` and `/v1/me/provider/*`
// cannot drift, and the client stops re-deriving a rule it gets wrong.
//
// Three properties hold by construction:
//
//   DENY BY DEFAULT   the set starts empty and rules ADD to it. A capability
//                     added to the enum and forgotten here is denied, not
//                     granted. The opposite default makes every omission a
//                     hole.
//   FIRST DENY WINS   precedence is one ordered list. Once a rank denies,
//                     nothing later re-grants.
//   RANK 0 IS ABSOLUTE  account eligibility is evaluated BEFORE the provider
//                     profile is even loaded.

/** Every capability, in the order the response lists them. Iterating this
 *  rather than `Object.values` at each call site keeps the response order
 *  stable for snapshot-style assertions. */
const ALL_CAPABILITIES: readonly ProviderCapability[] = [
  ProviderCapability.ViewOwnProfile,
  ProviderCapability.EditOwnProfile,
  ProviderCapability.CompleteOnboarding,
  ProviderCapability.SubmitForReview,
  ProviderCapability.ViewMarketplace,
  ProviderCapability.SubmitBid,
  ProviderCapability.ManageBookings,
  ProviderCapability.ViewEarnings,
  ProviderCapability.ManageVerification,
  ProviderCapability.PreviewMarketplace,
  ProviderCapability.AppealDecision,
];

/** The inputs the rules read. Assembled once so a rule cannot smuggle in an
 *  extra query — the service must stay three reads deep (docs/adr/0006, plus
 *  the grant read docs/adr/0013 adds). */
export interface CapabilityContext {
  accountEligible: boolean;
  hasProfile: boolean;
  onboardingState: string | null;
  standingState: string | null;
  /** Legacy status. Still the marketplace gate when WORK_ACCESS_ENFORCED is
   *  off, so the ONE decision point reflects the ONE rule actually in force
   *  rather than the one that is coming (docs/adr/0007). */
  legacyStatus: string | null;
  /** Axis 2. NULL is possible and means "the Sprint 7 backfill has not reached
   *  this row", NOT "verified" — verified on a database that has never seen a
   *  document would be a fabricated audit trail. Treated as UNVERIFIED. */
  verificationState: string | null;
  /** Axis 4. True iff a grant exists with revokedAt IS NULL and now() between
   *  its start and end. Computed in SQL, never from a status column, so expiry
   *  needs no writer (docs/adr/0005). */
  hasLiveWorkAccessGrant: boolean;
}

/** The three tables the decision reads, from the pool or a transaction. */
type CapabilityReader = Pick<PrismaTx, 'user' | 'providerProfile' | 'providerWorkAccessGrant'>;

type AccountFacts = {
  providerRoleRevokedAt?: Date | null;
  status: string;
  isActive: boolean;
  deletedAt: Date | null;
};
type ProfileFacts = {
  id: string;
  status: string;
  onboardingState: string | null;
  standingState: string | null;
  verificationState: string | null;
};

/** The facts the rules read, from rows already loaded. Shared by the single
 *  and the bulk read so the two cannot assemble a context differently. */
function contextFrom(
  user: AccountFacts | null,
  profile: ProfileFacts | null,
  hasLiveWorkAccessGrant: boolean,
): CapabilityContext {
  const accountEligible =
    user !== null &&
    !user.providerRoleRevokedAt &&
    user.deletedAt === null &&
    user.isActive &&
    user.status === 'ACTIVE';
  if (!accountEligible) {
    return {
      accountEligible: false,
      hasProfile: false,
      onboardingState: null,
      standingState: null,
      legacyStatus: null,
      verificationState: null,
      hasLiveWorkAccessGrant: false,
    };
  }
  return {
    accountEligible: true,
    hasProfile: profile !== null,
    onboardingState: profile?.onboardingState ?? null,
    standingState: profile?.standingState ?? null,
    legacyStatus: profile?.status ?? null,
    verificationState: profile?.verificationState ?? null,
    hasLiveWorkAccessGrant: profile !== null && hasLiveWorkAccessGrant,
  };
}

/** R17-E closure (E-13) — conditions WITHOUT which the precedence table can
 *  never grant VIEW_MARKETPLACE, as data. A bulk reader (the request-available
 *  fan-out) turns it into a SQL predicate to narrow candidates on indexed
 *  columns; the exact decision is still `decide()`, run on every candidate.
 *  The narrowing may only drop rows `decide()` would deny, which the matrix
 *  spec checks by comparing `marketplaceCandidateAdmits` with `decide` over
 *  every context.
 *
 *    account eligible   rank 0
 *    legacy status      rank 3 denies SUSPENDED (listed positively so the
 *                       (status, deletedAt, …) indexes stay usable); with
 *                       WORK_ACCESS_ENFORCED off, rank 7 needs ACTIVE
 *    standing           ranks 2–4 deny TERMINATED, SUSPENDED, RESTRICTED
 *    verification       rank 6, when VERIFICATION_ENFORCED
 *    live grant         rank 7, when WORK_ACCESS_ENFORCED */
export interface MarketplaceCandidateRule {
  legacyStatuses: readonly ('DRAFT' | 'PENDING_REVIEW' | 'ACTIVE' | 'REJECTED')[];
  standingStates: readonly (null | 'GOOD' | 'UNDER_REVIEW')[];
  requireVerified: boolean;
  requireLiveGrant: boolean;
}

export function marketplaceCandidateRule(flags: {
  workAccessEnforced: boolean;
  verificationEnforced: boolean;
}): MarketplaceCandidateRule {
  return {
    legacyStatuses: flags.workAccessEnforced
      ? ['DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'REJECTED']
      : ['ACTIVE'],
    standingStates: [null, 'GOOD', 'UNDER_REVIEW'],
    requireVerified: flags.verificationEnforced,
    requireLiveGrant: flags.workAccessEnforced,
  };
}

/** Does a context satisfy the rule? The JS reading of the same data the SQL
 *  predicate is built from; the matrix spec holds it against `decide`. */
export function marketplaceCandidateAdmits(
  rule: MarketplaceCandidateRule,
  ctx: CapabilityContext,
): boolean {
  return (
    ctx.accountEligible &&
    ctx.hasProfile &&
    (rule.legacyStatuses as readonly (string | null)[]).includes(ctx.legacyStatus) &&
    (rule.standingStates as readonly (string | null)[]).includes(ctx.standingState) &&
    (!rule.requireVerified || ctx.verificationState === 'VERIFIED') &&
    (!rule.requireLiveGrant || ctx.hasLiveWorkAccessGrant)
  );
}

@Injectable()
export class ProviderCapabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /** The capability set for a user. Never throws for an unknown or ineligible
   *  user: it returns an all-denied set, because "who is this?" and "what may
   *  they do?" are the same answer here — nothing. */
  async for(userId: string): Promise<ProviderCapabilitiesResponse> {
    return this.decide(await this.load(userId));
  }

  /** Evaluate already-loaded database facts for a batch projection without
   * per-provider reads. The canonical ordered rules stay in decide(). This is
   * a server-only projection helper; mutation guards still load fresh facts. */
  forContext(context: CapabilityContext): ProviderCapabilitiesResponse {
    return this.decide(context);
  }

  /** Read-only projections can load account and grant facts with profiles.
   * Keep the same account checks, rollout flags and precedence as for(). */
  canFromProjection(
    profile: ProfileFacts & {
      deletedAt: Date | null;
      user: AccountFacts | null;
      _count: { workAccessGrants: number };
    },
    capability: ProviderCapability,
  ): boolean {
    const context = contextFrom(
      profile.user,
      profile.deletedAt ? null : profile,
      profile._count.workAccessGrants > 0,
    );
    return this.forContext(context).allowed.includes(capability);
  }

  /** R17-E closure (E-13) — which of these users hold `capability` now.
   *
   *  The same decision as `for()`, for a page of users at once: at most three reads
   *  in total (accounts, profiles, live grants), never one per user, through
   *  `contextFrom` and `decide`. Pass `db` to read inside a transaction. */
  async holdersAmong(
    userIds: readonly string[],
    capability: ProviderCapability,
    db: CapabilityReader = this.prisma.client,
    projected?: readonly ProfileAccountFacts[],
  ): Promise<Set<string>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Set();
    // A bounded fan-out can bring fresh account/profile facts from the same
    // transaction. The batch stage loads them only after taking share locks.
    const { accounts, profiles } =
      projected?.length === ids.length && projected.every((p, i) => p.userId === ids[i])
        ? {
            accounts: projected.map(({ user, userId }) => ({ ...user, id: userId })),
            profiles: projected.filter((profile) => !profile.deletedAt),
          }
        : await this.loadProfiles(ids, db);
    const granted =
      profiles.length === 0
        ? []
        : await db.providerWorkAccessGrant.findMany({
            where: {
              providerProfileId: { in: profiles.map((p) => p.id) },
              ...liveGrantWhere(new Date()),
            },
            select: { providerProfileId: true },
          });
    const grantedProfiles = new Set(granted.map((g) => g.providerProfileId));
    const accountById = new Map(accounts.map((u) => [u.id, u]));
    const profileByUser = new Map(profiles.map((p) => [p.userId, p]));
    const holders = new Set<string>();
    for (const id of ids) {
      const profile = profileByUser.get(id) ?? null;
      const ctx = contextFrom(
        accountById.get(id) ?? null,
        profile,
        profile !== null && grantedProfiles.has(profile.id),
      );
      if (this.decide(ctx).allowed.includes(capability)) holders.add(id);
    }
    return holders;
  }

  private async loadProfiles(ids: string[], db: CapabilityReader) {
    const accounts = await db.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        isActive: true,
        deletedAt: true,
        providerRoleRevokedAt: true,
      },
    });
    const eligible = accounts
      .filter((u) => contextFrom(u, null, false).accountEligible)
      .map((u) => u.id);
    const profiles =
      eligible.length === 0
        ? []
        : await db.providerProfile.findMany({
            where: { userId: { in: eligible }, deletedAt: null },
            select: {
              id: true,
              userId: true,
              status: true,
              onboardingState: true,
              standingState: true,
              verificationState: true,
            },
          });
    return { accounts, profiles };
  }

  /** The candidate rule under the flags in force (see MarketplaceCandidateRule). */
  marketplaceCandidateRule(): MarketplaceCandidateRule {
    return marketplaceCandidateRule({
      workAccessEnforced: this.config.get('WORK_ACCESS_ENFORCED'),
      verificationEnforced: this.config.get('VERIFICATION_ENFORCED'),
    });
  }

  /** The candidate rule as a ProviderProfile predicate. A SUPERSET of the
   *  providers holding VIEW_MARKETPLACE: callers must still decide each one
   *  (holdersAmong) before acting on it. For a keyset fan-out scan, defer
   *  account and grant joins to that bounded bulk check. Joining accounts
   *  ahead of the page limit can scan the whole user table per profile
   *  after a burst of registrations, before statistics have caught up. */
  marketplaceCandidateWhere(
    now = new Date(),
    scope: 'full' | 'profile' = 'full',
  ): Prisma.ProviderProfileWhereInput {
    const rule = this.marketplaceCandidateRule();
    const standing = rule.standingStates.filter((s): s is 'GOOD' | 'UNDER_REVIEW' => s !== null);
    return {
      deletedAt: null,
      userId: { not: null },
      status: { in: [...rule.legacyStatuses] },
      ...(scope === 'full'
        ? {
            user: {
              status: 'ACTIVE' as const,
              isActive: true,
              deletedAt: null,
              providerRoleRevokedAt: null,
            },
          }
        : {}),
      AND: [
        {
          OR: [
            ...(rule.standingStates.includes(null) ? [{ standingState: null }] : []),
            { standingState: { in: standing } },
          ],
        },
        ...(rule.requireVerified ? [{ verificationState: 'VERIFIED' as const }] : []),
        ...(scope === 'full' && rule.requireLiveGrant
          ? [{ workAccessGrants: { some: liveGrantWhere(now) } }]
          : []),
      ],
    };
  }

  /** True when the user holds this capability. The form guards use. */
  async can(userId: string, capability: ProviderCapability): Promise<boolean> {
    const set = await this.for(userId);
    return set.allowed.includes(capability);
  }

  /** R17-E — the same decision, taken inside the caller's transaction.
   *
   *  For a write that creates an obligation on someone else's behalf — a
   *  seeker accepting a provider's bid — the guard on the request cannot
   *  help: it authorises the seeker, and the provider's standing may have
   *  changed in the days since they bid. This re-reads the provider's facts
   *  in the transaction that writes, after locking the account and profile
   *  rows FOR SHARE. Every writer of standing, legacy status and verification
   *  updates one of those two rows, so it either committed before this read
   *  (and is seen) or waits until the caller commits. A grant-only close is
   *  read at statement time, which orders this write before the close.
   *
   *  Callers must already hold any request/booking locks they take first, so
   *  the order is always request → account → profile. */
  async canInTransaction(
    userId: string,
    capability: ProviderCapability,
    tx: PrismaTx,
    profileLock: 'share' | 'update' = 'share',
  ): Promise<boolean> {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR SHARE`;
    // A quote already needs an exclusive profile lock. Acquire it directly
    // to avoid a deadlock between concurrent attempts to upgrade shared locks.
    if (profileLock === 'update') {
      await tx.$queryRaw`
        SELECT 1 FROM "ProviderProfile"
        WHERE "userId" = ${userId} AND "deletedAt" IS NULL
        FOR UPDATE`;
    } else {
      await tx.$queryRaw`
        SELECT 1 FROM "ProviderProfile"
        WHERE "userId" = ${userId} AND "deletedAt" IS NULL
        FOR SHARE`;
    }
    const set = this.decide(await this.load(userId, tx));
    return set.allowed.includes(capability);
  }

  /** R17-E closure — canInTransaction's locks, for a slice of users at once:
   *  their account rows, then their live profile rows, FOR SHARE, each in id
   *  order so two slices can never wait on each other. Two statements however
   *  many users. A writer of standing, legacy status or verification then
   *  either committed before the caller's next read or waits for its commit.
   *  Same lock order as canInTransaction: request → account → profile. */
  async lockProvidersForShare(userIds: readonly string[], tx: PrismaTx): Promise<void> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return;
    await tx.$queryRaw`
      SELECT 1 FROM "User" WHERE "id" = ANY(${ids}::text[]) ORDER BY "id" FOR SHARE`;
    await tx.$queryRaw`
      SELECT 1 FROM "ProviderProfile"
      WHERE "userId" = ANY(${ids}::text[]) AND "deletedAt" IS NULL
      ORDER BY "id" FOR SHARE`;
  }

  // ── inputs ───────────────────────────────────────────────────────────────

  private async load(
    userId: string,
    db: CapabilityReader = this.prisma.client,
  ): Promise<CapabilityContext> {
    // Rank 0 first, and on its own. The account read decides whether the
    // provider read is even relevant, and an ineligible account must produce
    // an all-denied set regardless of what its provider row says.
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { status: true, isActive: true, deletedAt: true, providerRoleRevokedAt: true },
    });

    if (!contextFrom(user, null, false).accountEligible) {
      // Deliberately does NOT load the profile. Nothing downstream can grant
      // anything, and not reading it keeps the ineligible path cheap and
      // impossible to accidentally make conditional on provider state.
      return contextFrom(null, null, false);
    }

    const profile = await db.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        status: true,
        onboardingState: true,
        standingState: true,
        verificationState: true,
      },
    });

    // The grant read is skipped entirely when there is no profile: there is
    // nothing to key it on, and a rule that cannot fire should not cost a
    // round trip.
    const grant =
      profile === null
        ? null
        : await db.providerWorkAccessGrant.findFirst({
            // "Live" is a time predicate evaluated by the database, not a
            // status column maintained by a job. A nightly sweep that fails
            // would otherwise leave access granted that nobody authorised
            // (docs/adr/0005 axis 4).
            where: { providerProfileId: profile.id, ...liveGrantWhere(new Date()) },
            select: { id: true },
          });

    return contextFrom(user, profile, grant !== null);
  }

  // ── the precedence table ─────────────────────────────────────────────────

  private decide(ctx: CapabilityContext): ProviderCapabilitiesResponse {
    const allowed = new Set<ProviderCapability>();
    const reasons = new Map<ProviderCapability, ProviderCapabilityDenialReason>();
    const nextActions: ProviderNextAction[] = [];
    let primaryReason: ProviderCapabilityDenialReason | null = null;

    const denyAll = (reason: ProviderCapabilityDenialReason) => {
      for (const c of ALL_CAPABILITIES) reasons.set(c, reason);
      primaryReason = reason;
    };

    // ── Rank 0 — account eligibility. Absolute. ──────────────────────────
    //
    // A suspended, locked, deleted, or deactivated account holds NO provider
    // capability, whatever its provider row says. This duplicates the session
    // layer's check on purpose: that check is correct today, but the
    // guarantee must not depend on one call site continuing to be reached.
    if (!ctx.accountEligible) {
      denyAll(ProviderCapabilityDenialReason.AccountIneligible);
      nextActions.push(ProviderNextAction.ContactSupport);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // ── Rank 1 — no provider profile. ────────────────────────────────────
    if (!ctx.hasProfile) {
      denyAll(ProviderCapabilityDenialReason.NoProviderProfile);
      nextActions.push(ProviderNextAction.CompleteProfile);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // From here the provider always sees their own profile: a locked-out
    // provider who cannot even read their own record has no way to understand
    // why, and support has nothing to point at.
    allowed.add(ProviderCapability.ViewOwnProfile);

    const standing = ctx.standingState;

    // ── Rank 2 — TERMINATED. Read-only, terminal, no appeal. ─────────────
    if (standing === 'TERMINATED') {
      primaryReason = ProviderCapabilityDenialReason.ProviderTerminated;
      for (const c of ALL_CAPABILITIES) {
        if (c !== ProviderCapability.ViewOwnProfile) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.ContactSupport);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // ── Rank 3 — SUSPENDED. Read + appeal only. ──────────────────────────
    //
    // Sprint 9B.7 — BOTH axes are consulted, and this is not defensive
    // padding. Admin suspension (`decideIfInStatus`) writes ONLY the legacy
    // `status` column, so a suspended provider's `standingState` is a
    // perfectly non-null 'GOOD' — a null-fallback like `onboardingFromLegacy`
    // would not catch it.
    //
    // Reading `standingState` alone was survivable only because rank 7 with
    // WORK_ACCESS_ENFORCED **off** re-checks `legacyStatus === 'ACTIVE'`, which
    // suspension does clear. Flip that flag on and rank 7 consults the grant
    // instead — at which point a suspended provider holding an ACTIVE grant
    // would be authorised to work, and arming the flag would silently
    // un-suspend everyone who holds one.
    //
    // ADR 0007's mapping table already says legacy SUSPENDED means standing
    // SUSPENDED. Either axis saying it is enough; this fails closed.
    if (standing === 'SUSPENDED' || ctx.legacyStatus === 'SUSPENDED') {
      primaryReason = ProviderCapabilityDenialReason.ProviderSuspended;
      allowed.add(ProviderCapability.AppealDecision);
      for (const c of ALL_CAPABILITIES) {
        if (!allowed.has(c)) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.AppealDecision);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // ── Rank 4 — RESTRICTED. Existing obligations only, no new work. ─────
    if (standing === 'RESTRICTED') {
      primaryReason = ProviderCapabilityDenialReason.ProviderRestricted;
      allowed.add(ProviderCapability.EditOwnProfile);
      // Bookings already accepted are obligations to a seeker. Cutting them
      // off punishes the customer for the provider's restriction.
      allowed.add(ProviderCapability.ManageBookings);
      allowed.add(ProviderCapability.ViewEarnings);
      // A restriction is not a reason to let someone's identity documents go
      // stale — that would turn a temporary restriction into a permanent one
      // the moment their verification lapsed.
      allowed.add(ProviderCapability.ManageVerification);
      allowed.add(ProviderCapability.AppealDecision);
      for (const c of ALL_CAPABILITIES) {
        if (!allowed.has(c)) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.AppealDecision);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // Standing is GOOD or UNDER_REVIEW. UNDER_REVIEW is deliberately NOT a
    // restriction: an investigation that has not concluded must not silently
    // take away someone's livelihood.
    allowed.add(ProviderCapability.EditOwnProfile);
    // Granted HERE, above rank 5, so every later rank inherits it: a provider
    // must be able to supply verification evidence whatever their onboarding
    // or verification state, or the one action that would unblock them is the
    // one the block takes away. Ranks 0-3 have already returned, so this is
    // exactly "eligible account, has a profile, not terminated, not
    // suspended".
    allowed.add(ProviderCapability.ManageVerification);

    // ── Rank 5 — onboarding. ─────────────────────────────────────────────
    //
    // THE DRAFT FIX. A provider whose onboarding is incomplete keeps
    // COMPLETE_ONBOARDING — that is the one thing they must be able to do,
    // and its absence is what made the onboarding surface unreachable.
    //
    // Falls back to the legacy status while the axes are being backfilled
    // (docs/adr/0007): a row the backfill has not reached must not be treated
    // as having no onboarding state at all.
    const onboarding = ctx.onboardingState ?? this.onboardingFromLegacy(ctx.legacyStatus);

    if (onboarding === 'DRAFT' || onboarding === 'NOT_STARTED' || onboarding === 'RETURNED') {
      primaryReason = ProviderCapabilityDenialReason.OnboardingIncomplete;
      allowed.add(ProviderCapability.CompleteOnboarding);
      allowed.add(ProviderCapability.SubmitForReview);
      for (const c of ALL_CAPABILITIES) {
        if (!allowed.has(c)) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.CompleteProfile, ProviderNextAction.SubmitApplication);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    if (onboarding === 'SUBMITTED' || onboarding === 'DOCUMENTS_REQUIRED') {
      primaryReason = ProviderCapabilityDenialReason.AwaitingReview;
      // Both states are queued applications. A separately approved identity
      // case and its grant cannot substitute for the final application
      // decision. This boundary precedes both rollout flags, so disabling
      // evidence/grant enforcement cannot approve an application implicitly.
      // Keep the review/withdraw surface and evidence management reachable;
      // the onboarding write service continues to enforce its edit lock.
      allowed.add(ProviderCapability.CompleteOnboarding);
      if (onboarding === 'DOCUMENTS_REQUIRED') {
        // Input is complete. Preserve the redacted preview that this state
        // previously reached through ranks 6/7; the preview's own policy
        // remains an additional gate and never exposes working endpoints.
        allowed.add(ProviderCapability.PreviewMarketplace);
        if (ctx.verificationState !== 'VERIFIED') {
          nextActions.push(ProviderNextAction.VerifyIdentity);
        }
      }
      for (const c of ALL_CAPABILITIES) {
        if (!allowed.has(c)) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.WaitForReview);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // ── Rank 6 — verification. ARMED in Sprint 9, behind a flag. ─────────
    //
    // docs/adr/0013. A NULL verificationState means the Sprint 7 axis
    // backfill has not reached this row — observed on real data — and is
    // treated as UNVERIFIED. Defaulting the other way would grant work on the
    // strength of a column nobody has written yet.
    if (this.config.get('VERIFICATION_ENFORCED')) {
      const verified = ctx.verificationState === 'VERIFIED';
      if (!verified) {
        primaryReason = ProviderCapabilityDenialReason.VerificationRequired;
        // Work is denied; onboarding and appeal are NOT. A provider who cannot
        // work must still be able to see why and act on it, or the denial is
        // a dead end.
        allowed.add(ProviderCapability.CompleteOnboarding);
        // Sprint 9B.9 — and they may look, if policy allows it. This is one of
        // the states where the whole message is "not yet", which is
        // what the preview is for.
        allowed.add(ProviderCapability.PreviewMarketplace);
        for (const c of ALL_CAPABILITIES) {
          if (!allowed.has(c)) reasons.set(c, primaryReason);
        }
        nextActions.push(ProviderNextAction.CompleteProfile);
        return this.render(allowed, reasons, nextActions, primaryReason);
      }
    }

    // ── Rank 7 — work access. ARMED in Sprint 9, behind a flag. ──────────
    //
    // The flag is the rollout control ADR 0005 asked for. OFF reproduces the
    // pre-Sprint-9 rule EXACTLY — the legacy status gate — so turning it off
    // is a true rollback rather than a different third behaviour. ON consults
    // the grant.
    //
    // The backfill migration (20260824084700) must have run before this is
    // enabled: it refuses to complete unless every working provider holds a
    // live grant, precisely so this flag cannot be armed against a state that
    // would lock out the supply side.
    const marketplaceOpen = this.config.get('WORK_ACCESS_ENFORCED')
      ? ctx.hasLiveWorkAccessGrant
      : ctx.legacyStatus === 'ACTIVE';

    if (!marketplaceOpen) {
      primaryReason = ProviderCapabilityDenialReason.NoWorkAccess;
      // Sprint 9B.9 — another "not yet" state: verified, but the grant is
      // missing, revoked or lapsed.
      allowed.add(ProviderCapability.PreviewMarketplace);
      for (const c of ALL_CAPABILITIES) {
        if (!allowed.has(c)) reasons.set(c, primaryReason);
      }
      nextActions.push(ProviderNextAction.WaitForReview);
      return this.render(allowed, reasons, nextActions, primaryReason);
    }

    // ── Rank 8 — subscription / recognition. Never grants, never denies. ──
    //
    // Nothing reads subscriptionTier, verified, or topPro. Asserted by a test
    // that flips every one of them and expects an identical capability set.
    allowed.add(ProviderCapability.ViewMarketplace);
    allowed.add(ProviderCapability.SubmitBid);
    allowed.add(ProviderCapability.ManageBookings);
    allowed.add(ProviderCapability.ViewEarnings);

    return this.render(allowed, reasons, nextActions, primaryReason);
  }

  /** Legacy status → onboarding axis, for rows the backfill has not reached.
   *  Mirrors the mapping table in docs/adr/0007 exactly. */
  private onboardingFromLegacy(status: string | null): string | null {
    switch (status) {
      case 'DRAFT':
        return 'DRAFT';
      case 'PENDING_REVIEW':
        return 'SUBMITTED';
      case 'ACTIVE':
      case 'SUSPENDED':
        return 'ACCEPTED';
      case 'REJECTED':
        return 'RETURNED';
      default:
        return null;
    }
  }

  private render(
    allowed: Set<ProviderCapability>,
    reasons: Map<ProviderCapability, ProviderCapabilityDenialReason>,
    nextActions: ProviderNextAction[],
    primaryReason: ProviderCapabilityDenialReason | null,
  ): ProviderCapabilitiesResponse {
    const capabilities: ProviderCapabilityDecision[] = ALL_CAPABILITIES.map((capability) => {
      const isAllowed = allowed.has(capability);
      return {
        capability,
        allowed: isAllowed,
        // A reason on an ALLOWED capability would be nonsense, and a missing
        // reason on a denied one leaves the client with nothing to render.
        ...(isAllowed ? {} : { reason: reasons.get(capability) ?? primaryReason ?? undefined }),
      };
    });

    return {
      capabilities,
      allowed: ALL_CAPABILITIES.filter((c) => allowed.has(c)),
      nextActions,
      primaryReason,
    };
  }
}

export { ALL_CAPABILITIES };
