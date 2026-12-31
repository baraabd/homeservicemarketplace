import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { CertifiedDirectoryService } from './certified-directory.service';

// Bump on wording or field changes. Unknown versions never become public.
export const SEARCH_CONSENT_VERSION = 'directory-search-v1';
const batchSize = 100;
const denied = () => new AppError('NOT_FOUND', 'Profile unavailable.', 404);
const conflict = () => new AppError('CONFLICT', 'Refresh your publication preferences.', 409);

@Injectable()
export class PublicProfileConsentService {
  constructor(
    private readonly directory: CertifiedDirectoryService,
    private readonly transactions: TransactionRunner,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  get origin() {
    const url = new URL(this.config.get('FRONTEND_URL') ?? 'https://bamrak.com');
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid public origin');
    return url.origin;
  }

  private async owner(db: PrismaTx, userId: string) {
    const profile = await db.providerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: { id: true, directoryHandle: true, publicProfileConsent: true },
    });
    if (!profile) throw denied();
    const [match] = await this.directory.searchCards(db, [profile.directoryHandle]);
    const consent = profile.publicProfileConsent;
    return {
      id: profile.id,
      revision: consent?.revision ?? 0,
      granted:
        consent?.ownerId === userId &&
        consent.version === SEARCH_CONSENT_VERSION &&
        !consent.revokedAt,
      card: match?.ownerId === userId ? match.card : null,
    };
  }

  status(userId: string) {
    return this.transactions.run(
      async (db) => {
        const { granted, card, revision } = await this.owner(db, userId);
        return {
          version: SEARCH_CONSENT_VERSION,
          revision,
          granted,
          eligible: !!card,
          url: granted && card ? this.profileUrl(card.handle) : null,
          preview: card ? { name: card.name, city: card.city, services: card.services } : null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async grant(userId: string, revision: number) {
    await this.transactions.run(async (db) => {
      const owner = await this.owner(db, userId);
      if (!owner.card) throw new AppError('FORBIDDEN', 'Profile unavailable for publication.', 403);
      if (owner.revision !== revision) throw conflict();
      if (owner.granted) return;
      const decision = {
        ownerId: userId,
        version: SEARCH_CONSENT_VERSION,
        grantedAt: new Date(),
        revokedAt: null,
      };
      const result =
        revision === 0
          ? await db.publicProfileConsent.createMany({
              data: [{ providerProfileId: owner.id, ...decision }],
              skipDuplicates: true,
            })
          : await db.publicProfileConsent.updateMany({
              where: { providerProfileId: owner.id, revision },
              data: { ...decision, revision: { increment: 1 } },
            });
      if (result.count !== 1) throw conflict();
    });
  }

  async revoke(userId: string) {
    // No dependency on plan, directory availability, or the current consent
    // version. Losing eligibility must not take away the withdrawal control.
    await this.prisma.client.publicProfileConsent.updateMany({
      where: { ownerId: userId, revokedAt: null, providerProfile: { userId } },
      data: { revokedAt: new Date(), revision: { increment: 1 } },
    });
  }

  private async published(db: PrismaTx, filter: { handle?: string; after?: string }) {
    const decisions = await db.publicProfileConsent.findMany({
      where: {
        revokedAt: null,
        version: SEARCH_CONSENT_VERSION,
        ...(filter.handle ? { providerProfile: { directoryHandle: filter.handle } } : {}),
        ...(filter.after ? { providerProfileId: { gt: filter.after } } : {}),
      },
      orderBy: { providerProfileId: 'asc' },
      take: filter.handle ? 1 : batchSize,
      select: {
        providerProfileId: true,
        ownerId: true,
        providerProfile: { select: { directoryHandle: true } },
      },
    });
    const owners = new Map(decisions.map((d) => [d.providerProfile.directoryHandle, d.ownerId]));
    const candidates = owners.size
      ? await this.directory.searchCards(db, Array.from(owners.keys()))
      : [];
    const cards = candidates
      .filter(({ card, ownerId }) => owners.get(card.handle) === ownerId)
      .map((m) => m.card);
    return {
      cards,
      next: decisions.length === batchSize ? decisions.at(-1)?.providerProfileId : undefined,
    };
  }

  async page(handle: string) {
    const { cards } = await this.transactions.run((db) => this.published(db, { handle }), {
      isolationLevel: 'RepeatableRead',
    });
    if (!cards[0]) throw denied();
    return cards[0];
  }

  profileUrl(handle: string) {
    return this.origin + '/professionals/' + handle;
  }

  async sitemap() {
    const items: string[] = [];
    let after: string | undefined;
    do {
      const batch = await this.transactions.run((db) => this.published(db, { after }), {
        isolationLevel: 'RepeatableRead',
      });
      for (const { handle } of batch.cards) {
        if (items.length >= 50_000)
          throw new AppError('DEPENDENCY_UNAVAILABLE', 'Sitemap capacity exceeded.', 503);
        items.push('<url><loc>' + this.profileUrl(handle) + '</loc></url>');
      }
      after = batch.next;
    } while (after);
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...items,
      '</urlset>',
    ].join('\n');
  }
}
