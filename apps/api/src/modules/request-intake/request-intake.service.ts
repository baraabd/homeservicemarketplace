import { entityReference } from '../../shared/identity/entity-reference';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  INTAKE_WORK_TYPE_LABELS,
  INTAKE_SHARED_QUESTION_IDS,
  type CreateServiceRequestRequest,
  type IntakeAiResult,
  type IntakeAnswers,
  type IntakeCatalogResponse,
  type IntakeDraftInput,
  type IntakeDraftUpdate,
  type IntakePublishedSnapshot,
  type IntakeSessionListResponse,
  type IntakeSessionView,
  type IntakeSpecialty,
  type IntakeWorkType,
  type IntakeWorkItemInput,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';

import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { ServiceCategoryRepository } from '../../infrastructure/persistence/services/service-category.repository';
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { AppError } from '../../shared/errors/app-error';
import {
  evaluateIntake,
  intakeItemAnswers,
  getIntakeTemplate,
  IntakePolicyError,
  listIntakeTemplates,
} from '@homeservicemarketplace/contracts/intake';
import { RequestIntakeAiService, type RequestIntakeAiInput } from './request-intake-ai.service';

type Draft = Prisma.RequestIntakeDraftGetPayload<{ include: { snapshot: true } }>;
type Evaluated = ReturnType<typeof evaluateIntake>;
type PublicationClaim =
  | { kind: 'replay'; requestId: string }
  | { kind: 'new'; draftId: string; snapshot: IntakePublishedSnapshot; description: string };

const ASSIST_CACHE_LIMIT = 256;
const ASSIST_CACHE_TTL_MS = 120_000;
type AssistanceEntry = { promise: Promise<IntakeAiResult>; expiresAt: number | null };

/** Owner-scoped persistence; policy and AI never write to the database themselves. */
@Injectable()
export class RequestIntakeService {
  // Process-local and short-lived: no private descriptions or results are written
  // to a shared cache. The Redis-backed user budgets still apply across replicas.
  private readonly assistance = new Map<string, AssistanceEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: ServiceCategoryRepository,
    private readonly ai: RequestIntakeAiService,
    private readonly rateLimits: RateLimitStore,
  ) {}

  async catalog(): Promise<IntakeCatalogResponse> {
    const active = new Set(
      (await this.categories.listActive()).filter((c) => c.isLeaf).map((c) => c.slug),
    );
    return {
      templates: listIntakeTemplates().filter((t) => active.has(t.specialty)),
      workTypeLabels: INTAKE_WORK_TYPE_LABELS,
    };
  }

  async list(userId: string): Promise<IntakeSessionListResponse> {
    const rows = await this.prisma.client.requestIntakeDraft.findMany({
      where: { userId, status: { in: ['DRAFT', 'REVIEWED'] } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 20,
      include: { snapshot: true },
    });
    return { items: rows.map((row) => this.view(row)) };
  }

  async detail(userId: string, id: string): Promise<IntakeSessionView> {
    return this.view(await this.owned(userId, entityReference(id)));
  }

  async create(userId: string, input: IntakeDraftInput): Promise<IntakeSessionView> {
    const specialty = await this.resolveSpecialty(input.categoryId);
    const evaluated = this.evaluate({
      ...input,
      specialty,
      workItems: input.workItems === undefined ? undefined : structuredClone(input.workItems),
    });
    this.assertValidAnswers(evaluated);
    const row = await this.prisma.client.requestIntakeDraft.create({
      data: {
        userId,
        categoryId: input.categoryId,
        specialty,
        workType: evaluated.workType,
        templateVersion: evaluated.templateVersion,
        description: evaluated.description,
        answers: evaluated.answers as Prisma.InputJsonValue,
        workItems: this.storedItems(evaluated),
      },
      include: { snapshot: true },
    });
    return this.view(row);
  }

  async update(userId: string, id: string, input: IntakeDraftUpdate): Promise<IntakeSessionView> {
    this.assertRevision(input.expectedRevision);
    return this.prisma.client.$transaction(async (tx) => {
      const current = await this.owned(userId, id, tx);
      this.assertWritable(current, input.expectedRevision);
      const categoryId = input.categoryId ?? current.categoryId;
      const specialty = await this.resolveSpecialty(categoryId, tx);
      this.assertAnswerEnvelope(input.answers === undefined ? {} : input.answers);
      const previous = this.policyInput(current);
      // Legacy clients patch the first item; they never erase additional work.
      const workItems =
        input.workItems === undefined
          ? previous.workItems?.map((item, index) =>
              index === 0
                ? {
                    ...item,
                    workType: input.workType ?? item.workType,
                    answers: { ...item.answers, ...intakeItemAnswers(input.answers ?? {}) },
                  }
                : item,
            )
          : structuredClone(input.workItems);
      const evaluated = this.evaluate(
        {
          specialty,
          workType: input.workType ?? previous.workType,
          description: input.description ?? current.description,
          answers: { ...previous.answers, ...input.answers },
          workItems,
        },
        previous,
      );
      this.assertValidAnswers(evaluated);
      const changed = await tx.requestIntakeDraft.updateMany({
        where: {
          id,
          userId,
          revision: input.expectedRevision,
          status: { in: ['DRAFT', 'REVIEWED'] },
        },
        data: {
          categoryId,
          specialty,
          workType: evaluated.workType,
          description: evaluated.description,
          answers: evaluated.answers as Prisma.InputJsonValue,
          workItems: this.storedItems(evaluated),
          templateVersion: evaluated.templateVersion,
          revision: { increment: 1 },
          status: 'DRAFT',
          reviewedRevision: null,
          reviewedAt: null,
        },
      });
      if (changed.count !== 1)
        this.writeConflict(await this.owned(userId, id, tx), input.expectedRevision);
      return this.view(await this.owned(userId, id, tx));
    });
  }

  async review(userId: string, id: string, expectedRevision: number): Promise<IntakeSessionView> {
    this.assertRevision(expectedRevision);
    return this.prisma.client.$transaction(async (tx) => {
      const row = await this.owned(userId, id, tx);
      this.assertWritable(row, expectedRevision);
      await this.assertCategoryCurrent(row, tx);
      const evaluated = this.evaluate(this.policyInput(row));
      this.assertReady(evaluated);
      // A saved scope can be reviewed under the current questions. Upgrade only
      // on that explicit review and invalidate any old publication reference.
      const upgrade = row.templateVersion !== evaluated.templateVersion;
      const changed = await tx.requestIntakeDraft.updateMany({
        where: { id, userId, revision: expectedRevision, status: { in: ['DRAFT', 'REVIEWED'] } },
        data: {
          status: 'REVIEWED',
          reviewedRevision: upgrade ? expectedRevision + 1 : expectedRevision,
          reviewedAt: new Date(),
          ...(upgrade
            ? {
                revision: { increment: 1 },
                templateVersion: evaluated.templateVersion,
                answers: evaluated.answers as Prisma.InputJsonValue,
                workItems: this.storedItems(evaluated),
              }
            : {}),
        },
      });
      if (changed.count !== 1)
        this.writeConflict(await this.owned(userId, id, tx), expectedRevision);
      return this.view(await this.owned(userId, id, tx));
    });
  }

  async discard(userId: string, id: string, expectedRevision: number): Promise<IntakeSessionView> {
    this.assertRevision(expectedRevision);
    return this.prisma.client.$transaction(async (tx) => {
      const row = await this.owned(userId, id, tx);
      this.assertWritable(row, expectedRevision);
      const changed = await tx.requestIntakeDraft.updateMany({
        where: { id, userId, revision: expectedRevision, status: { in: ['DRAFT', 'REVIEWED'] } },
        data: {
          status: 'DISCARDED',
          revision: { increment: 1 },
          reviewedRevision: null,
          reviewedAt: null,
        },
      });
      if (changed.count !== 1)
        this.writeConflict(await this.owned(userId, id, tx), expectedRevision);
      return this.view(await this.owned(userId, id, tx));
    });
  }

  async assist(
    userId: string,
    id: string,
    expectedRevision: number,
    locale: 'ar' | 'en',
    workItemId?: string,
  ): Promise<{ revision: number; result: IntakeAiResult }> {
    this.assertRevision(expectedRevision);
    const row = await this.owned(userId, id);
    this.assertWritable(row, expectedRevision);
    const evaluated = this.evaluate(this.policyInput(row));
    const item =
      workItemId === undefined
        ? evaluated.workItems[0]
        : evaluated.workItems.find((entry) => entry.id === workItemId);
    if (!item)
      throw new AppError('VALIDATION_ERROR', 'The selected work item does not exist.', 400, {
        reason: 'INTAKE_WORK_ITEM_MISSING',
      });
    if (evaluated.evaluation.readiness === 'safety_hold') {
      return {
        revision: row.revision,
        result: {
          mode: 'guided',
          workItemId: item.id,
          suggestions: [],
          questionId: null,
          questionText: null,
          message: evaluated.evaluation.safetyMessage ?? {
            ar: 'توقف واتبع إرشادات السلامة.',
            en: 'Stop and follow the safety guidance.',
          },
        },
      };
    }
    const availability = this.ai.availability();
    if (!availability.available)
      return {
        revision: expectedRevision,
        result: { ...availability.result, workItemId: item.id },
      };
    const key = createHash('sha256')
      .update(JSON.stringify([userId, id, expectedRevision, item.id, locale]))
      .digest('hex');
    const result = await this.assistOnce(key, userId, {
      description: evaluated.description,
      specialty: evaluated.specialty,
      workType: item.workType,
      answers: {
        ...Object.fromEntries(
          Object.entries(evaluated.answers).filter(([id]) =>
            (INTAKE_SHARED_QUESTION_IDS as readonly string[]).includes(id),
          ),
        ),
        ...item.answers,
      },
      questions: item.questions,
      locale,
    });
    // A model reply is only valid for the answers it saw. Never write proposals,
    // and reject replies that crossed an edit, publication or discard.
    try {
      this.assertWritable(await this.owned(userId, id), expectedRevision);
    } catch (error) {
      this.assistance.delete(key);
      throw error;
    }
    return {
      revision: expectedRevision,
      result: { ...structuredClone(result), workItemId: item.id },
    };
  }

  private assistOnce(
    key: string,
    userId: string,
    input: RequestIntakeAiInput,
  ): Promise<IntakeAiResult> {
    const now = Date.now();
    for (const [cachedKey, entry] of this.assistance)
      if (entry.expiresAt !== null && entry.expiresAt <= now) this.assistance.delete(cachedKey);
    const existing = this.assistance.get(key);
    if (existing) return existing.promise;
    if (this.assistance.size >= ASSIST_CACHE_LIMIT) {
      // Evict a completed result, never an in-flight call that another request
      // might join. This also bounds simultaneous provider requests per process.
      const completed = [...this.assistance].find(([, entry]) => entry.expiresAt !== null);
      if (completed) this.assistance.delete(completed[0]);
      else
        throw new AppError(
          'RATE_LIMITED',
          'Description assistance is busy. Please try again shortly.',
          429,
          { reason: 'INTAKE_AI_RATE_LIMITED' },
        );
    }
    const entry: AssistanceEntry = {
      expiresAt: null,
      // Register before the asynchronous budget/provider work starts, so two
      // concurrent requests for one saved revision share both cost and response.
      promise: Promise.resolve().then(async () => {
        try {
          const decisions = await Promise.all([
            this.rateLimits.consume({
              bucket: 'request-intake:assist:minute',
              identity: userId,
              limit: 30,
              windowMs: 60_000,
            }),
            this.rateLimits.consume({
              bucket: 'request-intake:assist:hour',
              identity: userId,
              limit: 180,
              windowMs: 3_600_000,
            }),
          ]);
          if (decisions.some((decision) => decision.isBlocked))
            throw new AppError(
              'RATE_LIMITED',
              'Too many description assistance requests. Please try again later.',
              429,
              { reason: 'INTAKE_AI_RATE_LIMITED' },
            );
          const result = await this.ai.suggest(input);
          if (result.mode === 'ai') entry.expiresAt = Date.now() + ASSIST_CACHE_TTL_MS;
          // A transient failure must be retryable on this same unchanged draft.
          else this.assistance.delete(key);
          return result;
        } catch (error) {
          this.assistance.delete(key);
          throw error;
        }
      }),
    };
    this.assistance.set(key, entry);
    return entry.promise;
  }

  assertPublicationInput(input: CreateServiceRequestRequest): void {
    const hasId = input.intakeId !== undefined;
    const hasRevision = input.intakeRevision !== undefined;
    if (hasId !== hasRevision || (input.intakeLocale !== undefined && !hasId)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Intake ID and revision must be supplied together.',
        400,
        { reason: 'INTAKE_REFERENCE_REQUIRED' },
      );
    }
    if (hasId) {
      if (
        typeof input.intakeId !== 'string' ||
        input.intakeId.length < 1 ||
        input.intakeId.length > 64 ||
        !input.categoryId
      ) {
        throw new AppError('VALIDATION_ERROR', 'A valid intake and category are required.', 400);
      }
      this.assertRevision(input.intakeRevision!);
      if (
        input.intakeLocale !== undefined &&
        input.intakeLocale !== 'ar' &&
        input.intakeLocale !== 'en'
      ) {
        throw new AppError('VALIDATION_ERROR', 'Unsupported intake language.', 400);
      }
    }
  }

  async submittedRequestId(
    userId: string,
    input: CreateServiceRequestRequest,
  ): Promise<string | null> {
    if (!input.intakeId) return null;
    const row = await this.owned(userId, input.intakeId);
    this.assertPublicationReference(row, input);
    return row.status === 'SUBMITTED' ? (row.snapshot?.requestId ?? null) : null;
  }

  async assertReplayBinding(requestId: string, intakeId?: string): Promise<void> {
    if (!intakeId) return;
    const snapshot = await this.prisma.client.serviceRequestIntakeSnapshot.findUnique({
      where: { requestId },
    });
    if (!snapshot || snapshot.draftId !== intakeId) {
      throw new AppError(
        'CONFLICT',
        'This submission key already belongs to a different request.',
        409,
        { reason: 'INTAKE_IDEMPOTENCY_CONFLICT' },
      );
    }
  }

  /** Called INSIDE RequestsService's transaction, before creating anything. */
  async claimPublication(
    tx: PrismaTx,
    userId: string,
    input: CreateServiceRequestRequest,
  ): Promise<PublicationClaim> {
    const row = await this.owned(userId, input.intakeId!, tx);
    this.assertPublicationReference(row, input);
    if (row.status === 'SUBMITTED' && row.snapshot)
      return { kind: 'replay', requestId: row.snapshot.requestId };
    if (row.status !== 'REVIEWED' || row.reviewedRevision !== row.revision || !row.reviewedAt) {
      throw new AppError('CONFLICT', 'Review the current description before publishing.', 409, {
        reason: 'INTAKE_REVIEW_REQUIRED',
      });
    }
    await this.assertCategoryCurrent(row, tx);
    const evaluated = this.evaluate(this.policyInput(row));
    if (row.templateVersion !== evaluated.templateVersion)
      throw new AppError(
        'CONFLICT',
        'The questions have changed. Save and review the current draft.',
        409,
        { reason: 'INTAKE_TEMPLATE_CHANGED' },
      );
    this.assertReady(evaluated);
    // Conditional UPDATE locks the draft until request+snapshot+event+outbox
    // commit. A concurrent patch cannot invalidate a successfully claimed scope.
    const claimed = await tx.requestIntakeDraft.updateMany({
      where: {
        id: row.id,
        userId,
        revision: row.revision,
        status: 'REVIEWED',
        reviewedRevision: row.revision,
        reviewedAt: { not: null },
      },
      data: { status: 'SUBMITTED' },
    });
    if (claimed.count !== 1) {
      const current = await this.owned(userId, row.id, tx);
      this.assertPublicationReference(current, input);
      if (current.status === 'SUBMITTED' && current.snapshot)
        return { kind: 'replay', requestId: current.snapshot.requestId };
      this.writeConflict(current, input.intakeRevision!);
    }
    const snapshot: IntakePublishedSnapshot = {
      intakeId: row.id,
      intakeRevision: row.revision,
      templateVersion: evaluated.templateVersion,
      specialty: evaluated.specialty,
      workType: evaluated.workType,
      description: evaluated.description,
      answers: evaluated.answers,
      workItems: evaluated.workItems.map(({ id, workType, answers }) => ({
        id,
        workType,
        answers,
      })),
      evaluation: evaluated.evaluation,
      review: evaluated.review,
    };
    return {
      kind: 'new',
      draftId: row.id,
      snapshot,
      description: evaluated.review.summary[input.intakeLocale ?? 'ar'],
    };
  }

  async attachSnapshot(
    tx: PrismaTx,
    requestId: string,
    claim: Extract<PublicationClaim, { kind: 'new' }>,
  ): Promise<void> {
    await tx.serviceRequestIntakeSnapshot.create({
      data: {
        requestId,
        draftId: claim.draftId,
        intakeRevision: claim.snapshot.intakeRevision,
        templateVersion: claim.snapshot.templateVersion,
        snapshot: claim.snapshot as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async assertScopeEditable(tx: PrismaTx, requestId: string): Promise<void> {
    if (
      await tx.serviceRequestIntakeSnapshot.findUnique({
        where: { requestId },
        select: { requestId: true },
      })
    ) {
      throw new AppError('CONFLICT', 'Create a new request to change the confirmed scope.', 409, {
        reason: 'INTAKE_SCOPE_IMMUTABLE',
      });
    }
  }

  private async owned(
    userId: string,
    reference: string | ReturnType<typeof entityReference>,
    tx?: PrismaTx,
  ): Promise<Draft> {
    const key = typeof reference === 'string' ? { id: reference } : reference;
    const row = await (tx ?? this.prisma.client).requestIntakeDraft.findFirst({
      where: { ...key, userId },
      include: { snapshot: true },
    });
    if (!row) throw new AppError('NOT_FOUND', 'Intake draft not found.', 404);
    return row;
  }

  private async resolveSpecialty(categoryId: string, tx?: PrismaTx): Promise<IntakeSpecialty> {
    const category = await this.categories.findById(categoryId, tx);
    const template =
      category?.isActive && category.isLeaf ? getIntakeTemplate(category.slug) : null;
    if (!template)
      throw new AppError(
        'VALIDATION_ERROR',
        'Guided intake is unavailable for this category.',
        400,
        { reason: 'INTAKE_CATEGORY_UNSUPPORTED' },
      );
    return template.specialty;
  }

  private async assertCategoryCurrent(row: Draft, tx: PrismaTx): Promise<void> {
    if ((await this.resolveSpecialty(row.categoryId, tx)) !== row.specialty) {
      throw new AppError(
        'CONFLICT',
        'The category has changed. Save and review the current draft.',
        409,
        { reason: 'INTAKE_CATEGORY_CHANGED' },
      );
    }
  }

  private policyInput(row: Draft) {
    return {
      specialty: row.specialty as IntakeSpecialty,
      workType: row.workType as IntakeWorkType,
      description: row.description,
      answers: row.answers as IntakeAnswers,
      workItems:
        Array.isArray(row.workItems) && row.workItems.length
          ? (row.workItems as unknown as IntakeWorkItemInput[])
          : undefined,
    };
  }

  private storedItems(evaluated: Evaluated): Prisma.InputJsonValue {
    return evaluated.workItems.map(({ id, workType, answers }) => ({
      id,
      workType,
      answers,
    })) as Prisma.InputJsonValue;
  }

  private evaluate(
    input: Parameters<typeof evaluateIntake>[0],
    previous?: Parameters<typeof evaluateIntake>[1],
  ): Evaluated {
    this.assertAnswerEnvelope(input.answers);
    try {
      return evaluateIntake(input, previous);
    } catch (error) {
      if (error instanceof IntakePolicyError)
        throw new AppError('VALIDATION_ERROR', 'The intake answers are invalid.', 400, {
          reason: error.code,
        });
      throw error;
    }
  }

  private assertAnswerEnvelope(answers: unknown): void {
    if (
      !answers ||
      typeof answers !== 'object' ||
      Array.isArray(answers) ||
      Object.keys(answers).length > 64 ||
      JSON.stringify(answers).length > 16_000 ||
      Object.keys(answers).some(
        (key) =>
          !/^[a-z][a-zA-Z0-9_]{0,63}$/.test(key) ||
          ['constructor', 'prototype', '__proto__'].includes(key),
      )
    ) {
      throw new AppError('VALIDATION_ERROR', 'The intake answers are invalid.', 400, {
        reason: 'INTAKE_ANSWERS_INVALID',
      });
    }
  }

  private assertValidAnswers(evaluated: Evaluated): void {
    // In particular, never normalize away an explicit hazardous mixed choice.
    if (evaluated.evaluation.invalidAnswerIds.length)
      throw new AppError('VALIDATION_ERROR', 'Correct the highlighted answers.', 400, {
        reason: 'INTAKE_ANSWERS_INVALID',
        questionIds: evaluated.evaluation.invalidAnswerIds,
      });
  }

  private assertReady(evaluated: Evaluated): void {
    if (!evaluated.evaluation.canPublish)
      throw new AppError(
        'CONFLICT',
        'Complete the required questions and resolve any safety hold before publishing.',
        409,
        {
          reason: 'INTAKE_NOT_READY',
          readiness: evaluated.evaluation.readiness,
          missingRequiredIds: evaluated.evaluation.missingRequiredIds,
        },
      );
  }

  private assertPublicationReference(row: Draft, input: CreateServiceRequestRequest): void {
    if (row.revision !== input.intakeRevision) this.writeConflict(row, input.intakeRevision!);
    if (row.categoryId !== input.categoryId)
      throw new AppError(
        'VALIDATION_ERROR',
        'The request category does not match the reviewed intake.',
        400,
        { reason: 'INTAKE_CATEGORY_MISMATCH' },
      );
  }

  private assertRevision(revision: number): void {
    if (!Number.isInteger(revision) || revision < 1 || revision > 2_147_483_646)
      throw new AppError('VALIDATION_ERROR', 'A valid intake revision is required.', 400);
  }

  private assertWritable(row: Draft, revision: number): void {
    if (row.revision !== revision || !['DRAFT', 'REVIEWED'].includes(row.status))
      this.writeConflict(row, revision);
  }

  private writeConflict(row: Draft, revision: number): never {
    throw new AppError(
      'CONFLICT',
      row.revision !== revision
        ? 'This draft changed. Reload the latest version before continuing.'
        : 'This draft is no longer editable.',
      409,
      {
        reason: row.revision !== revision ? 'INTAKE_REVISION_CONFLICT' : 'INTAKE_CLOSED',
        currentRevision: row.revision,
      },
    );
  }

  private view(row: Draft): IntakeSessionView {
    const evaluated = this.evaluate(this.policyInput(row));
    const staleReview =
      row.status === 'REVIEWED' && row.templateVersion !== evaluated.templateVersion;
    return {
      id: row.id,
      publicCode: row.publicCode,
      revision: row.revision,
      status: staleReview ? 'DRAFT' : row.status,
      reviewedRevision: staleReview ? null : row.reviewedRevision,
      reviewedAt: staleReview ? null : (row.reviewedAt?.toISOString() ?? null),
      templateVersion: row.templateVersion,
      specialty: evaluated.specialty,
      categoryId: row.categoryId,
      workType: evaluated.workType,
      description: evaluated.description,
      answers: evaluated.answers,
      questions: evaluated.questions,
      workItems: evaluated.workItems,
      evaluation: evaluated.evaluation,
      review: evaluated.review,
      ai: this.ai.availability().result,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      submittedRequestId: row.snapshot?.requestId ?? null,
    };
  }
}
