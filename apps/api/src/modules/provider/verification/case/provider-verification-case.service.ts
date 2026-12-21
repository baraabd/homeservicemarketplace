import { Injectable } from '@nestjs/common';
import type { Prisma, PrismaTx, VerificationCaseState } from '@homeservicemarketplace/database';
import type {
  MediaScanStateCode,
  ProviderVerificationCase,
  ProviderVerificationDecisionSummary,
  ProviderVerificationRequirement,
  ProviderVerificationCaseActionCode,
  VerificationCaseStateCode,
  VerificationDocumentKindCode,
} from '@homeservicemarketplace/contracts';

import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import { AuditService } from '../../../iam/audit/audit.service';
import { AppError } from '../../../../shared/errors/app-error';
import {
  RequirementResolutionError,
  resolveRequirements,
  type CandidatePolicy,
} from '../policy/requirement-resolver';
import { offerableCaseActions } from '../policy/case-transitions';
import {
  manualMediaSelect,
  manualDocumentSelect,
  resolveManualReviews,
} from '../media/manual-identity-policy';
import { joiningSubmissionQueued } from './joining-submission';
import { ACTIVE_CASE_STATES, decideCaseCreation, type ExistingCase } from './case-creation-policy';

// Sprint 9B.2 — the provider asks to start verification.
//
// docs/adr/0010 · docs/adr/0013
//
// Orchestration only. WHICH case a request refers to is decided by
// case-creation-policy.ts; WHAT must be proven is resolved by
// requirement-resolver.ts. Both are pure and tested without a database, so the
// rules cannot drift into the query layer.
//
// Every method takes a USER id and derives the provider profile itself. A
// method that accepted a providerProfileId from the caller would be an IDOR by
// construction, so the signature is the defence.

export interface CreateCaseInput {
  /** Client-supplied replay key. Optional; scoped per provider. */
  idempotencyKey?: string | null;
}

/**
 * What this service returns IS the published contract — not a lookalike.
 *
 * Sprint 9B.13. This used to be a structurally similar interface of its own
 * (`state: VerificationCaseState`, `kind: string`, `scanState: string`), and
 * the controller bridged the gap with `as unknown as`. That cast is a promise
 * with nothing behind it: the wire shape drifted away from
 * `ProviderVerificationCase` — `requirements` became a nested snapshot object
 * — and neither the compiler nor a single test noticed, because every API test
 * asserted the shape the API produced rather than the shape it published.
 *
 * Aliasing the contract directly is what makes the compiler the guard. The
 * mapper below now cannot return anything the client is not expecting, and the
 * controller needs no cast at all, so the next drift is a build failure.
 */
export type ProviderCaseView = ProviderVerificationCase;

export interface CreateCaseResult {
  case: ProviderCaseView;
  /** False when an existing case was resumed — the ordinary retry outcome. */
  created: boolean;
}

@Injectable()
export class ProviderVerificationCaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
  ) {}

  async createOrResume(userId: string, input: CreateCaseInput): Promise<CreateCaseResult> {
    const profile = await this.ownProfile(userId);
    const now = new Date();

    const cases = await this.casesFor(profile.id);
    const decision = decideCaseCreation({
      cases,
      idempotencyKey: input.idempotencyKey ?? null,
      now,
    });

    if (decision.action === 'REFUSE') {
      throw refusal(decision.code);
    }

    if (decision.action === 'RESUME') {
      const resumed = await this.loadCase(profile.id, userId, decision.caseId);
      // A resume is a RETRY, and it is recorded as one. Six CREATED rows for a
      // single case would misrepresent a flaky connection as six attempts to
      // be verified.
      await this.audit.record({
        type: 'VERIFICATION_CASE_RESUMED',
        userId,
        metadata: {
          providerProfileId: profile.id,
          caseId: resumed.id,
          caseState: resumed.state,
        },
      });
      return { case: resumed, created: false };
    }

    // ── resolve what this provider must prove ────────────────────────────
    const resolved = await this.resolveFor(profile, now);

    return this.tx.run(async (trx: PrismaTx) => {
      let row;
      try {
        row = await trx.verificationCase.create({
          data: {
            providerProfileId: profile.id,
            state: 'DRAFT',
            policyVersion: resolved.policyVersion,
            // The case must stand alone: a reviewer checklist and any later
            // replay must not depend on the policy row still existing, or
            // still saying what it said today.
            requirementsSnapshot: resolved as unknown as Prisma.InputJsonValue,
            // The case's own column is `country`; the value comes from the
            // provider's operating area.
            country: resolved.subjectScope.countryCode,
            providerType: profile.providerType ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
          },
        });
      } catch (err) {
        throw translateWriteError(err);
      }

      await this.audit.record(
        {
          type: 'VERIFICATION_CASE_CREATED',
          userId,
          metadata: {
            providerProfileId: profile.id,
            caseId: row.id,
            policyVersion: resolved.policyVersion,
          },
        },
        trx,
      );

      return { case: toView(row), created: true };
    });
  }

  /** The case a provider is currently looking at: the open one, or the most
   *  recent closed one so a rejection stays visible and appealable. */
  async current(userId: string): Promise<{ case: ProviderCaseView | null }> {
    const profile = await this.ownProfile(userId);
    const rows = await this.prisma.client.verificationCase.findMany({
      where: { providerProfileId: profile.id },
      select: PROVIDER_CASE_SELECT,
      orderBy: [{ createdAt: 'desc' }],
    });
    if (rows.length === 0) return { case: null };

    const open = rows.find((r) => ACTIVE_CASE_STATES.includes(r.state));
    return { case: await this.project(profile.id, userId, open ?? rows[0]) };
  }

  /** Basic details precede market and specialty selection. Keep the policy
   * date pinned to case creation while resolving the final application scope. */
  async joiningRequirements(userId: string, createdAt: Date, tx: PrismaTx) {
    return this.resolveFor(await this.ownProfile(userId, tx), createdAt, tx);
  }

  // ── internals ──────────────────────────────────────────────────────────

  private async ownProfile(userId: string, db: PrismaTx = this.prisma.client) {
    const profile = await db.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        // Policy uses the stable ISO code, never a translated display label.
        serviceAreaCountryCode: true,
        serviceAreaCountry: true,
        providerType: true,
        serviceCategories: { select: { serviceCategoryId: true } },
        categoryApplications: {
          where: { status: 'PENDING', supersededAt: null },
          select: { serviceCategoryId: true },
        },
      },
    });
    if (!profile) {
      throw new AppError('NOT_FOUND', 'No provider profile for this account.', 404);
    }
    return profile;
  }

  private async casesFor(providerProfileId: string): Promise<ExistingCase[]> {
    const rows = await this.prisma.client.verificationCase.findMany({
      where: { providerProfileId },
      select: { id: true, state: true, createdAt: true, idempotencyKey: true },
      orderBy: [{ createdAt: 'desc' }],
    });
    return rows;
  }

  private async loadCase(
    providerProfileId: string,
    userId: string,
    caseId: string,
  ): Promise<ProviderCaseView> {
    const row = await this.prisma.client.verificationCase.findFirst({
      // Scoped to the profile, not just the id: a case id is not a capability.
      where: { id: caseId, providerProfileId },
      // A resume must preserve the same evidence and decision projection as
      // current(). Scalar-only reads silently emptied both on the upload page.
      select: PROVIDER_CASE_SELECT,
    });
    if (!row) throw new AppError('NOT_FOUND', 'Verification case not found.', 404);
    return this.project(providerProfileId, userId, row);
  }

  private async project(
    id: string,
    userId: string,
    row: Prisma.VerificationCaseGetPayload<{ select: typeof PROVIDER_CASE_SELECT }>,
  ): Promise<ProviderCaseView> {
    const view = toView(row);
    if (
      row.documents?.some(
        (d) =>
          d.mediaAsset?.detectedMimeType &&
          ['PENDING', 'SCAN_FAILED'].includes(d.mediaAsset.scanState),
      )
    ) {
      const { states } = await resolveManualReviews(
        this.prisma.client,
        row.id,
        userId,
        row.documents,
        true,
      );
      view.documents.forEach((doc, index) => {
        doc.manualReview = states.get(row.documents[index].mediaAssetId);
      });
    }
    if (await joiningSubmissionQueued(this.prisma.client, { id, userId }, row))
      view.submissionQueued = true;
    return view;
  }

  private async resolveFor(
    profile: {
      serviceAreaCountry: string | null;
      serviceAreaCountryCode?: string | null;
      providerType: 'INDIVIDUAL' | 'BUSINESS' | null;
      serviceCategories: Array<{ serviceCategoryId: string }>;
      categoryApplications?: Array<{ serviceCategoryId: string }>;
    },
    at: Date,
    db: PrismaTx = this.prisma.client,
  ) {
    const policies = (await db.verificationRequirementPolicy.findMany({
      select: {
        version: true,
        country: true,
        providerType: true,
        categoryId: true,
        requirements: true,
        publishedAt: true,
        retiredAt: true,
      },
    })) as unknown as CandidatePolicy[];

    const countryCode = verificationCountryCode(profile);
    const subjectScope = {
      countryCode,
      providerType: profile.providerType ?? null,
      // Applications are reviewed after identity. Include them now so a new
      // licensed specialty cannot receive a grant under an unrelated checklist.
      categoryIds: [
        ...new Set([
          ...profile.serviceCategories.map((c) => c.serviceCategoryId),
          ...(profile.categoryApplications ?? []).map((c) => c.serviceCategoryId),
        ]),
      ].sort(),
    };
    try {
      const resolved = resolveRequirements({
        country: countryCode,
        providerType: subjectScope.providerType,
        categoryIds: subjectScope.categoryIds,
        policies,
        at,
      });
      return { ...resolved, subjectScope };
    } catch (err) {
      if (err instanceof RequirementResolutionError) {
        // Deliberately NOT a 400. The provider did nothing wrong: nobody has
        // published a policy that applies to them, or two contradict. Resolving
        // to an empty requirement set instead would verify them with no
        // evidence, which is the one silent success this whole design exists
        // to prevent.
        throw new AppError(
          'DEPENDENCY_UNAVAILABLE',
          'Verification is not available for your account yet. Support has been notified.',
          503,
          { reason: err.code },
        );
      }
      throw err;
    }
  }
}

/** Legacy rows may already store a code in the display field. Names cannot
 * safely be inferred, especially when translated, so only codes are accepted. */
function verificationCountryCode(profile: {
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry: string | null;
}): string | null {
  for (const value of [profile.serviceAreaCountryCode, profile.serviceAreaCountry]) {
    if (value && /^[a-z]{2}$/i.test(value.trim())) return value.trim().toUpperCase();
  }
  return null;
}

function refusal(code: 'ALREADY_VERIFIED' | 'MULTIPLE_ACTIVE_CASES'): AppError {
  if (code === 'ALREADY_VERIFIED') {
    return new AppError(
      'CONFLICT',
      'This account is already verified. Ask support if you need to re-verify.',
      409,
      { reason: code },
    );
  }
  return new AppError(
    'CONFLICT',
    'Your verification is in an inconsistent state. Support has been notified.',
    409,
    { reason: code },
  );
}

/**
 * A P2002 from either partial index has to reach the client as the same stable
 * error a sequential duplicate produces. Leaking the Prisma code would be
 * unhelpful and would disclose index names.
 */
function translateWriteError(err: unknown): AppError {
  const code = (err as { code?: string })?.code;
  if (code === 'P2002') {
    const target = String((err as { meta?: { target?: unknown } })?.meta?.target ?? '');
    if (target.includes('idempotencyKey')) {
      return new AppError(
        'CONFLICT',
        'This request was already processed. Fetch your current verification case.',
        409,
        { reason: 'DUPLICATE_IDEMPOTENCY_KEY' },
      );
    }
    return new AppError('CONFLICT', 'A verification case is already open for this account.', 409, {
      reason: 'CASE_ALREADY_OPEN',
    });
  }
  if (err instanceof AppError) return err;
  throw err;
}

/** The columns a provider may see about their own case.
 *
 *  NAMED, not spread. `reviewerNotes` sits on the same row and must never
 *  reach this surface: it is a reviewer's internal prose about a person, and
 *  Sprint 9B.5 already keeps it off the notification for the same reason. A
 *  `select` that named the row wholesale would leak it the first time someone
 *  added a field. */
export const PROVIDER_CASE_SELECT = {
  id: true,
  state: true,
  policyVersion: true,
  createdAt: true,
  updatedAt: true,
  submittedAt: true,
  requirementsSnapshot: true,
  documents: {
    select: {
      id: true,
      ...manualDocumentSelect,
      uploadedAt: true,
      mediaAsset: { select: manualMediaSelect },
    },
    orderBy: [{ uploadedAt: 'asc' }],
  },
  decisions: {
    select: { outcome: true, reasonCode: true, decidedAt: true },
    orderBy: [{ decidedAt: 'desc' }],
    take: 1,
  },
  // `satisfies` rather than an annotation or `as const`: it CHECKS the shape
  // against Prisma's select type while leaving the literals narrow enough for
  // Prisma to infer the row type. An annotation widens the result to the whole
  // model; `as const` makes the orderBy arrays readonly, which Prisma rejects.
} satisfies Prisma.VerificationCaseSelect;

interface CaseRowForView {
  id: string;
  state: VerificationCaseState;
  policyVersion: string;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  requirementsSnapshot?: Prisma.JsonValue | null;
  documents?: Array<{
    id: string;
    kind: string;
    serviceCategoryId: string | null;
    uploadedAt: Date;
    supersededAt: Date | null;
    mediaAsset: { scanState: string };
  }>;
  decisions?: Array<{ outcome: string; reasonCode: string; decidedAt: Date }>;
}

/**
 * Unwrap the stored snapshot into the two fields the CONTRACT publishes.
 *
 * Sprint 9B.13 — this used to hand the raw snapshot straight out as
 * `requirements`, so the wire carried
 *
 *   requirements: { requirements: [...], policyVersion, verificationRequired }
 *
 * while `ProviderVerificationCase` declares
 *
 *   requirements: ProviderVerificationRequirement[]
 *   verificationRequired: boolean
 *
 * The mismatch survived a controller cast (`as unknown as`), so nothing in the
 * API noticed, and every API test asserted the shape the API produced rather
 * than the shape it promised. The web client, written against the contract,
 * calls `case.requirements.filter(...)` — which throws on an object, and the
 * object is truthy so its `?? []` guard never fired. The provider verification
 * screen was broken for every provider who had a case at all.
 *
 * A snapshot is JSON on a row that may predate any given shape, so this reads
 * defensively and returns an empty requirement list rather than throwing: a
 * provider seeing "nothing outstanding" on an unreadable snapshot is wrong, but
 * a 500 on their own verification screen is worse and tells them nothing.
 */
/** The document kinds the CONTRACT admits. A snapshot naming anything else is
 *  either older than the current catalogue or corrupt; either way the client
 *  has no label for it and no screen to satisfy it on. */
const CONTRACT_DOCUMENT_KINDS: readonly VerificationDocumentKindCode[] = [
  'INDIVIDUAL_IDENTITY',
  'BUSINESS_REGISTRATION',
  'AUTHORIZED_REPRESENTATIVE_IDENTITY',
  'CATEGORY_LICENSE',
];

function isContractKind(value: unknown): value is VerificationDocumentKindCode {
  return (
    typeof value === 'string' && (CONTRACT_DOCUMENT_KINDS as readonly string[]).includes(value)
  );
}

export function unwrapSnapshot(snapshot: Prisma.JsonValue | null | undefined): {
  requirements: ProviderVerificationRequirement[];
  verificationRequired: boolean;
} {
  const snap = (snapshot ?? {}) as {
    requirements?: unknown;
    verificationRequired?: unknown;
  };
  const list = Array.isArray(snap.requirements) ? snap.requirements : [];

  const requirements: ProviderVerificationRequirement[] = [];
  for (const entry of list) {
    const item = (entry ?? {}) as { kind?: unknown; serviceCategoryId?: unknown };
    // An entry whose kind is not a contract code is DROPPED, not coerced.
    // Emitting `{ kind: '' }` would typecheck only with a cast and would reach
    // the client as a checklist row with no label and no way to satisfy it.
    if (!isContractKind(item.kind)) continue;
    requirements.push({
      kind: item.kind,
      serviceCategoryId: typeof item.serviceCategoryId === 'string' ? item.serviceCategoryId : null,
    });
  }

  return {
    requirements,
    // Absent means "required". The safe reading of a snapshot we cannot fully
    // parse is that verification applies, never that it does not — the same
    // fail-closed choice the policy makes for `verificationRequired`.
    verificationRequired: snap.verificationRequired !== false,
  };
}

function toView(row: CaseRowForView): ProviderCaseView {
  const decision = row.decisions?.[0];
  const snapshot = unwrapSnapshot(row.requirementsSnapshot);
  return {
    id: row.id,
    // Database enum -> contract union. Narrowing at the LEAF, where the two
    // vocabularies genuinely coincide (a Prisma enum value is one of these by
    // construction), rather than casting the whole object and losing every
    // other field's check with it.
    state: row.state as VerificationCaseStateCode,
    policyVersion: row.policyVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
    // Sprint 9B.24 — from the ONE transition table, with actor 'provider'.
    //
    // Not a hand-written list and not derived on the client: the reviewer
    // surface already receives its actions this way, and the whole point of
    // case-transitions.ts is that there is one answer to "what may happen to
    // this case" rather than one per consumer.
    //
    // `offerable`, not `available`: legal AND backed by a working command.
    availableActions: offerableCaseActions(
      row.state,
      'provider',
    ) as ProviderVerificationCaseActionCode[],
    requirements: snapshot.requirements,
    verificationRequired: snapshot.verificationRequired,
    documents: (row.documents ?? []).map((d) => ({
      id: d.id,
      kind: d.kind as VerificationDocumentKindCode,
      serviceCategoryId: d.serviceCategoryId,
      // The media pipeline's verdict, surfaced verbatim so the client can tell
      // "still scanning" from "quarantined" from "refused before scanning" —
      // three different things to say to the person waiting.
      scanState: d.mediaAsset.scanState as MediaScanStateCode,
      uploadedAt: d.uploadedAt.toISOString(),
      superseded: d.supersededAt !== null,
    })),
    latestDecision: decision
      ? {
          outcome: decision.outcome as ProviderVerificationDecisionSummary['outcome'],
          reasonCode: decision.reasonCode,
          decidedAt: decision.decidedAt.toISOString(),
        }
      : null,
  };
}
