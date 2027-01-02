import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { assertPrimaryAdmin } from '../iam/authorization/primary-admin';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service';
import { NeighborhoodIndexabilityService } from './neighborhood-indexability.service';
import {
  neighborhoodPath,
  NeighborhoodPublicationService,
} from './neighborhood-publication.service';

const decision = z
  .strictObject({
    updatedAt: z.iso.datetime(),
    action: z.enum([
      'approve-content',
      'allow-without-provider',
      'revoke-exception',
      'hold',
      'release',
    ]),
    reason: z.string().trim().min(10).max(350).optional(),
  })
  .refine((value) => (value.action === 'allow-without-provider') === !!value.reason);
const conflict = () => new AppError('CONFLICT', 'Review the current page before deciding.', 409);

@Injectable()
export class NeighborhoodReviewService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
    private readonly catalog: NeighborhoodCatalogService,
    private readonly policy: NeighborhoodIndexabilityService,
    private readonly publication: NeighborhoodPublicationService,
  ) {}

  async review() {
    const enabled = await this.publication.enabled();
    const now = new Date();
    const owner = this.config.get('PRIMARY_ADMIN_USER_ID');
    const pages = (await this.catalog.load('aleppo'))
      .filter((p) => !p.removedAt)
      .map((p) => {
        const gate = this.policy.evaluate(p, now, owner);
        return {
          id: p.id,
          path: neighborhoodPath(p),
          titleAr: p.titleAr,
          descriptionAr: p.descriptionAr,
          contentAr: p.contentAr,
          requestMessageAr: p.requestMessageAr,
          updatedAt: p.updatedAt.toISOString(),
          isActive: p.isActive,
          isPublished: gate.status === 200,
          acceptsRequests: p.acceptsRequests,
          hasVerifiedCoverage: gate.verified,
          manualNoIndex: p.manualNoIndex,
          isIndexable: enabled && gate.isIndexable,
          allowZeroProviderIndexing: p.allowZeroProviderIndexing,
          reviewed: gate.reviewed,
          validContent: gate.validContent,
          guidanceAr: p.guidanceAr,
          guidanceSource: p.guidanceSource,
          guidanceAt: p.guidanceAt,
        };
      });
    return { enabled, pages };
  }

  async decide(actorId: string, id: string, input: unknown) {
    const parsed = decision.safeParse(input);
    if (!parsed.success || id.length > 128)
      throw new AppError('VALIDATION_ERROR', 'Invalid page decision.', 400);
    const { action, reason, updatedAt } = parsed.data;
    const page = (await this.catalog.load('aleppo')).find((p) => p.id === id && !p.removedAt);
    if (!page) throw new AppError('NOT_FOUND', 'Page not found.', 404);
    const now = new Date();
    const gate = this.policy.evaluate(page, now, actorId);
    if (page.updatedAt.toISOString() !== updatedAt) throw conflict();
    if (action === 'approve-content' && (!gate.validContent || gate.status !== 200))
      throw conflict();
    if (
      action === 'allow-without-provider' &&
      (!gate.reviewed ||
        !page.acceptsRequests ||
        gate.status !== 200 ||
        !page.isActive ||
        page.manualNoIndex ||
        gate.verified ||
        !page.requestMessageAr?.trim() ||
        page.allowZeroProviderIndexing)
    )
      throw conflict();

    return this.db.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR UPDATE`;
      await assertPrimaryAdmin(actorId, tx, this.config);
      const data =
        action === 'approve-content'
          ? { qualityApprovedBy: actorId, qualityApprovedAt: now }
          : action === 'allow-without-provider'
            ? {
                allowZeroProviderIndexing: true,
                zeroProviderApprovedBy: actorId,
                zeroProviderApprovedAt: now,
                zeroProviderReason: reason,
              }
            : action === 'revoke-exception'
              ? {
                  allowZeroProviderIndexing: false,
                  zeroProviderApprovedBy: null,
                  zeroProviderApprovedAt: null,
                  zeroProviderReason: null,
                }
              : { manualNoIndex: action === 'hold' };
      const saved = await tx.neighborhoodSeoPage.updateMany({
        where: { id, updatedAt: page.updatedAt, removedAt: null },
        data: {
          ...data,
          updatedAt: new Date(Math.max(now.getTime(), page.updatedAt.getTime() + 1)),
        },
      });
      if (saved.count !== 1) throw conflict();
      await tx.auditEvent.create({
        data: {
          userId: actorId,
          type: 'ADMIN_SETTING_UPDATED',
          metadata: { setting: 'neighborhood-indexability', action, pageId: id },
        },
      });
      return { saved: true };
    });
  }
}
