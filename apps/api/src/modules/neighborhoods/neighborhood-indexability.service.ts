import { NeighborhoodDocumentSchema } from './neighborhood.contract';
import { Injectable } from '@nestjs/common';
import type { NeighborhoodCatalogEntry } from './neighborhood-catalog.service';

export type NeighborhoodStatus = 200 | 404 | 410;

// Editors publish independently of crawler eligibility. A real request-only
// area remains usable even if coverage or the underlying active flag changes.
@Injectable()
export class NeighborhoodIndexabilityService {
  evaluate(page: NeighborhoodCatalogEntry, now: Date, ownerId?: string) {
    const status: NeighborhoodStatus =
      page.removedAt && page.removedAt <= now
        ? 410
        : page.isPublished &&
            page.publishedAt &&
            page.publishedAt <= now &&
            (page.isActive || page.acceptsRequests)
          ? 200
          : 404;
    const reviewed = (date: Date | null) => !!date && date >= page.contentUpdatedAt && date <= now;
    const fields = NeighborhoodDocumentSchema.shape;
    const validContent =
      page.hasUniqueLocalContent &&
      fields.titleAr.safeParse(page.titleAr).success &&
      fields.descriptionAr.safeParse(page.descriptionAr).success &&
      fields.contentAr.safeParse(page.contentAr).success &&
      fields.neighborhoodAr.safeParse(page.neighborhoodAr).success &&
      fields.cityAr.safeParse(page.cityAr).success &&
      fields.serviceAr.safeParse(page.serviceAr).success &&
      fields.serviceSlug.safeParse(page.serviceSlug).success &&
      fields.neighborhoodSlug.safeParse(page.neighborhoodSlug).success &&
      fields.requestMessageAr.safeParse(page.requestMessageAr).success &&
      fields.guidance.safeParse(
        page.guidanceAr === null
          ? null
          : {
              text: page.guidanceAr,
              source: page.guidanceSource,
              date: page.guidanceAt?.toISOString(),
            },
      ).success &&
      page.descriptionAr.trim().length >= 40 &&
      page.contentAr.trim().length >= 180 &&
      page.contentUpdatedAt <= now;
    const quality =
      !!page.qualityApprovedBy?.trim() && reviewed(page.qualityApprovedAt) && validContent;
    const verified = page.verifiedProviderCount > 0;
    const requestOnly =
      !!ownerId &&
      page.allowZeroProviderIndexing &&
      page.zeroProviderApprovedBy === ownerId &&
      reviewed(page.zeroProviderApprovedAt) &&
      !!page.zeroProviderReason?.trim() &&
      !!page.requestMessageAr?.trim();
    const isIndexable =
      status === 200 &&
      page.isActive &&
      page.acceptsRequests &&
      !page.manualNoIndex &&
      quality &&
      (verified || requestOnly);
    return { status, isIndexable, verified, reviewed: quality, validContent };
  }
}
