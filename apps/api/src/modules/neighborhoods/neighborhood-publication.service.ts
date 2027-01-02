import { Injectable } from '@nestjs/common';
import { guideTopicLinks } from '@homeservicemarketplace/contracts';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  NeighborhoodCatalogService,
  type NeighborhoodCatalogEntry,
} from './neighborhood-catalog.service';
import { NeighborhoodIndexabilityService } from './neighborhood-indexability.service';
import { NeighborhoodCacheService } from './neighborhood-cache.service';
import {
  NeighborhoodDirectorySchema,
  NeighborhoodDocumentSchema,
  neighborhoodSlug,
} from './neighborhood.contract';
import { renderNeighborhoodDirectory, renderNeighborhoodDocument } from './neighborhood.document';

const site = 'https://bamrak.com';
const directoryPath = (city: string) => '/cities/' + city + '/neighborhoods';
export const neighborhoodPath = (page: NeighborhoodCatalogEntry) =>
  directoryPath(page.citySlug) +
  '/' +
  page.neighborhoodSlug +
  (page.serviceSlug ? '/' + page.serviceSlug : '');
const place = (p: NeighborhoodCatalogEntry) => ({
  slug: p.neighborhoodSlug,
  labelAr: p.neighborhoodAr,
  labelEn: p.neighborhoodEn,
});
const link = (p: NeighborhoodCatalogEntry) => ({
  href: neighborhoodPath(p),
  label: p.neighborhoodAr,
});
const latest = (p: NeighborhoodCatalogEntry) =>
  new Date(Math.max(p.contentUpdatedAt.getTime(), p.publishedAt?.getTime() ?? 0)).toISOString();
type Route = { city: string; slug?: string; service?: string };
type Result =
  | { status: 404 | 410 }
  | { status: 301; location: string }
  | { status: 200; html: string; isIndexable: boolean };
type Publication = {
  page: NeighborhoodCatalogEntry;
  gate: ReturnType<NeighborhoodIndexabilityService['evaluate']>;
};

@Injectable()
export class NeighborhoodPublicationService {
  constructor(
    private readonly db: PrismaService,
    private readonly catalog: NeighborhoodCatalogService,
    private readonly policy: NeighborhoodIndexabilityService,
    private readonly cache: NeighborhoodCacheService,
    private readonly config: AppConfigService,
  ) {}

  async enabled() {
    const row = await this.db.client.platformSetting.findUnique({
      where: { key: 'neighborhood-seo.aleppo' },
      select: { value: true },
    });
    return row?.value === true;
  }

  private async snapshot({ city, slug, service }: Route) {
    if (
      city !== 'aleppo' ||
      [slug, service].some(
        (part) => part !== undefined && !neighborhoodSlug.safeParse(part).success,
      )
    )
      return [];
    if (!(await this.enabled())) return [];
    const entries = await this.catalog.load(city);
    const now = new Date();
    const owner = this.config.get('PRIMARY_ADMIN_USER_ID');
    return entries.map((page) => ({ page, gate: this.policy.evaluate(page, now, owner) }));
  }

  async sitemap() {
    const entries = await this.snapshot({ city: 'aleppo' });
    const urls = entries
      .filter((row) => row.gate.isIndexable)
      .map(
        ({ page }) =>
          '<url><loc>' +
          site +
          neighborhoodPath(page) +
          '</loc><lastmod>' +
          latest(page) +
          '</lastmod></url>',
      );
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls,
      '</urlset>',
    ].join('\n');
  }

  async context(route: Route) {
    const entries = await this.snapshot(route);
    const visible = entries.filter((e) => e.gate.status === 200).map((e) => e.page);
    if (!route.slug)
      return {
        status: 200,
        body: { neighborhoods: visible.filter((p) => !p.serviceSlug).map(place) },
      };
    const entry = entries.find(
      ({ page: p }) =>
        p.neighborhoodSlug === route.slug && p.serviceSlug === (route.service ?? null),
    );
    if (!entry || entry.gate.status !== 200)
      return { status: entry?.gate.status ?? 404, body: null };
    const p = entry.page;
    return {
      status: 200,
      body: {
        city: { slug: p.citySlug, labelAr: p.cityAr, labelEn: p.cityEn },
        neighborhood: place(p),
        service: p.serviceSlug,
        acceptsRequests: p.acceptsRequests,
      },
    };
  }

  async document(route: Route): Promise<Result> {
    const entries = await this.snapshot(route);
    const visible = entries.filter((e) => e.gate.status === 200).map((e) => e.page);
    const overviews = visible.filter((p) => !p.serviceSlug);
    if (!route.slug) {
      if (route.city !== 'aleppo') return { status: 404 };
      const data = NeighborhoodDirectorySchema.parse({
        citySlug: route.city,
        cityAr: overviews[0]?.cityAr ?? 'حلب',
        canonical: site + directoryPath(route.city),
        links: overviews.map(link),
      });
      const html = await this.cache.html(data, () => renderNeighborhoodDirectory(data));
      return { status: 200, html, isIndexable: false };
    }
    const slug = route.slug;
    const entry = entries.find(
      ({ page: p }) =>
        (p.neighborhoodSlug === slug || p.aliases.includes(slug)) &&
        p.serviceSlug === (route.service ?? null),
    );
    if (!entry) return { status: 404 };
    if (entry.gate.status !== 200) return { status: entry.gate.status };
    if (entry.page.neighborhoodSlug !== slug)
      return { status: 301, location: site + neighborhoodPath(entry.page) };
    return this.pageDocument(entry, visible, overviews);
  }

  private async pageDocument(
    { page: p, gate }: Publication,
    visible: NeighborhoodCatalogEntry[],
    overviews: NeighborhoodCatalogEntry[],
  ): Promise<Result> {
    const overview = overviews.find((row) => row.neighborhoodId === p.neighborhoodId);
    const neighborSlugs = new Set(p.adjacentSlugs);
    const neighbors = overviews.filter(
      (row) => row.neighborhoodId !== p.neighborhoodId && neighborSlugs.has(row.neighborhoodSlug),
    );
    const services = visible.filter(
      (row) => row.neighborhoodId === p.neighborhoodId && row.serviceSlug && row.id !== p.id,
    );
    const data = NeighborhoodDocumentSchema.parse({
      citySlug: p.citySlug,
      cityAr: p.cityAr,
      neighborhoodSlug: p.neighborhoodSlug,
      neighborhoodAr: p.neighborhoodAr,
      serviceSlug: p.serviceSlug,
      serviceAr: p.serviceAr,
      titleAr: p.titleAr,
      descriptionAr: p.descriptionAr,
      contentAr: p.contentAr,
      guidance:
        p.guidanceAr && p.guidanceAt && p.guidanceSource
          ? {
              text: p.guidanceAr,
              source: p.guidanceSource,
              date: p.guidanceAt.toISOString(),
            }
          : null,
      requestMessageAr: p.acceptsRequests && !gate.verified ? p.requestMessageAr : null,
      requestHref: p.acceptsRequests
        ? ['/r/customer/neighborhood', p.citySlug, p.neighborhoodSlug, p.serviceSlug]
            .filter(Boolean)
            .join('/')
        : null,
      hasVerifiedCoverage: gate.verified,
      canonical: site + neighborhoodPath(p),
      isIndexable: gate.isIndexable,
      updated: latest(p),
      neighbors: neighbors.slice(0, 6).map(link),
      services: services
        .slice(0, 6)
        .map((row) => ({ href: neighborhoodPath(row), label: row.serviceAr })),
      guides: await this.guides(p),
      overviewHref: overview && p.serviceSlug ? neighborhoodPath(overview) : null,
      directoryHref: overviews.length ? directoryPath(p.citySlug) : null,
    });
    const html = await this.cache.html(data, () => renderNeighborhoodDocument(data));
    return { status: 200, html, isIndexable: gate.isIndexable };
  }

  private async guides(p: NeighborhoodCatalogEntry) {
    const rows = await this.db.client.editorialArticle.findMany({
      where: { publishedAt: { not: null } },
      select: { slug: true, liveTitle: true },
      orderBy: [{ publishedAt: 'desc' }, { slug: 'asc' }],
      take: 100,
    });
    const target = p.serviceSlug ? '/services/' + p.serviceSlug : '/cities/' + p.citySlug;
    return rows
      .filter((r) => r.liveTitle && guideTopicLinks(r.slug).some((l) => l.href === target))
      .slice(0, 3)
      .map((r) => ({ href: '/guides/' + r.slug, label: r.liveTitle }));
  }
}
