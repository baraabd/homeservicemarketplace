import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { authorizeAction } from '../staff-work/work-policy';
import { Injectable } from '@nestjs/common';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_SEARCH_LIMIT,
  ARTICLE_LIMITS,
  ARTICLE_PAGE_SIZE,
  GUIDES_PER_PAGE,
  ARTICLE_SLUG,
  type ArticleSponsor,
  type ArticleDraft,
  type ArticlePage,
  type EditorialDocument,
  type EditorialItem,
  type PublishedGuide,
} from '@homeservicemarketplace/contracts';
import { Prisma, type EditorialArticle, type PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { assertPrimaryAdmin } from '../iam/authorization/primary-admin';
import { activeSponsor, sponsorSchema } from './editorial.sponsorship';

const categorySchema = z.enum(ARTICLE_CATEGORIES);
const text = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine((value) => !value.replace(/[\n\r\t]/gu, '').match(/[\p{Cc}\p{Cs}]/u));
const slugSchema = z.string().max(ARTICLE_LIMITS.slug).regex(ARTICLE_SLUG);
const draftSchema = z.strictObject({
  version: z.int().min(0),
  title: text(ARTICLE_LIMITS.title),
  summary: text(ARTICLE_LIMITS.summary),
  body: text(ARTICLE_LIMITS.body),
  category: categorySchema.optional(),
  sponsor: sponsorSchema.nullable().optional(),
});
const reviewSchema = z.strictObject({
  version: z.int().positive(),
  decision: z.enum(['publish', 'return', 'withdraw']),
  sponsorReviewed: z.boolean().optional(),
});
const submittedSchema = z.strictObject({ version: z.int().positive() });
const pageSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,4}$/u)
  .default('1');

const live = { publishedAt: { not: null } };
const publicOrder: Prisma.EditorialArticleOrderByWithRelationInput[] = [
  { publishedAt: 'desc' },
  { slug: 'asc' },
];
// Keep the HTML archive bounded, splitting only between whole journal pages.
const archiveSize = 14 * GUIDES_PER_PAGE;
const missing = () => new AppError('NOT_FOUND', 'Guide unavailable.', 404);
const stale = () =>
  new AppError('CONFLICT', 'Reload the guide and review the current revision.', 409);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const validated = schema.safeParse(input);
  if (!validated.success) throw new AppError('VALIDATION_ERROR', 'Invalid guide data.', 400);
  return validated.data;
}

const summaryFields = {
  slug: true,
  title: true,
  version: true,
  submittedAt: true,
  publishedAt: true,
  liveVersion: true,
  category: true,
  sponsor: true,
} as const;

export function toItem(row: Pick<EditorialArticle, keyof typeof summaryFields>): EditorialItem {
  return {
    slug: row.slug,
    title: row.title,
    version: row.version,
    live: !!row.publishedAt,
    category: categorySchema.parse(row.category),
    sponsored: row.sponsor !== null,
    stage: row.submittedAt ? 'review' : row.liveVersion === row.version ? 'published' : 'draft',
  };
}

function document(row: EditorialArticle): EditorialDocument {
  return {
    ...toItem(row),
    summary: row.summary,
    body: row.body,
    sponsor: row.sponsor === null ? null : sponsorSchema.parse(row.sponsor),
  };
}

const filtersSchema = z.object({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/u)
    .transform(Number)
    .pipe(z.int().max(ARTICLE_PAGE_SIZE))
    .default(ARTICLE_PAGE_SIZE),
  category: categorySchema.optional(),
  q: z
    .string()
    .trim()
    .max(ARTICLE_SEARCH_LIMIT)
    .refine((q) => !/[\p{Cc}\p{Cs}]/u.test(q))
    .optional(),
});

function pagination(page: unknown, filters: unknown) {
  const { limit, category, q } = parse(filtersSchema, filters);
  // Escape SQL LIKE wildcards in literal reader searches. Prisma binds values.
  const match = q
    ? { contains: q.replace(/[\\_%]/gu, '\\$&'), mode: 'insensitive' as const }
    : undefined;
  return {
    category,
    match,
    limit,
    window: { skip: (Number(parse(pageSchema, page)) - 1) * limit, take: limit + 1 },
  };
}

function pageResult<T>(items: T[], limit: number): ArticlePage<T> {
  return { items: items.slice(0, limit), more: items.length > limit };
}

const publicFields = {
  slug: true,
  liveTitle: true,
  liveSummary: true,
  liveCategory: true,
  publishedAt: true,
} as const;

function publicItem(row: Pick<EditorialArticle, keyof typeof publicFields>) {
  return {
    slug: slugSchema.parse(row.slug),
    title: row.liveTitle!,
    summary: row.liveSummary!,
    category: categorySchema.parse(row.liveCategory),
    publishedAt: row.publishedAt!.toISOString(),
  };
}

type Revision = Partial<ArticleDraft> &
  Partial<
    Pick<
      EditorialArticle,
      | 'submittedAt'
      | 'publishedAt'
      | 'modifiedAt'
      | 'liveVersion'
      | 'liveTitle'
      | 'liveSummary'
      | 'liveBody'
      | 'liveCategory'
    >
  > & { liveSponsor?: { revision: number; placement: ArticleSponsor } | null };

// An omitted sponsor (older editor) preserves the draft. An explicit null
// removes the placement. Prisma distinguishes SQL NULL from JSON null.
function values<T extends Revision>({ sponsor, liveSponsor, ...fields }: T) {
  return {
    ...fields,
    ...(sponsor !== undefined ? { sponsor: sponsor ?? Prisma.DbNull } : {}),
    ...(liveSponsor !== undefined ? { liveSponsor: liveSponsor ?? Prisma.DbNull } : {}),
  };
}

type Command =
  | { action: 'save'; draft: ArticleDraft }
  | { action: 'submit' | 'publish' | 'return' | 'withdraw'; sponsorReviewed?: boolean };

export function changes(row: EditorialArticle, command: Command, now: Date): Revision {
  // A submitted draft is frozen until accepted or explicitly returned. A
  // separate live snapshot keeps unapproved revisions off the public site.
  switch (command.action) {
    case 'save':
      if (row.submittedAt) throw stale();
      return command.draft;
    case 'submit':
      if (toItem(row).stage !== 'draft') throw stale();
      return { submittedAt: now };
    case 'publish':
      if (!row.submittedAt) throw stale();
      if (row.sponsor !== null && !command.sponsorReviewed)
        throw new AppError('VALIDATION_ERROR', 'Review the sponsor before publication.', 400);
      return {
        submittedAt: null,
        publishedAt: row.publishedAt ?? now,
        modifiedAt: now,
        liveVersion: row.version + 1,
        liveTitle: row.title,
        liveSummary: row.summary,
        liveBody: row.body,
        liveCategory: row.category,
        liveSponsor:
          row.sponsor === null
            ? null
            : {
                revision: row.version + 1,
                placement: parse(sponsorSchema, row.sponsor),
              },
      };
    case 'return':
      if (!row.submittedAt) throw stale();
      return { submittedAt: null };
    case 'withdraw':
      if (!row.publishedAt) throw stale();
      return {
        submittedAt: null,
        publishedAt: null,
        modifiedAt: null,
        liveVersion: null,
        liveTitle: null,
        liveSummary: null,
        liveBody: null,
        liveCategory: 'planning',
        liveSponsor: null,
      };
  }
}

@Injectable()
export class EditorialService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async articles(page: unknown, filters: unknown = {}) {
    const { window, match, category, limit } = pagination(page, filters);
    const rows = await this.db.client.editorialArticle.findMany({
      ...window,
      where: {
        category,
        ...(match && { OR: [{ title: match }, { summary: match }, { slug: match }] }),
      },
      orderBy: [{ updatedAt: 'desc' }, { slug: 'asc' }],
      select: summaryFields,
    });
    return pageResult(rows.map(toItem), limit);
  }

  async article(slug: string) {
    const row = await this.db.client.editorialArticle.findUnique({
      where: { slug: parse(slugSchema, slug) },
    });
    if (!row) throw missing();
    return document(row);
  }

  save(actorId: string, slug: string, input: unknown) {
    const { version, ...draft } = parse(draftSchema, input);
    return this.write(actorId, slug, version, { action: 'save', draft });
  }

  submit(actorId: string, slug: string, input: unknown) {
    return this.write(actorId, slug, parse(submittedSchema, input).version, { action: 'submit' });
  }

  review(actorId: string, slug: string, input: unknown) {
    const { version, decision, sponsorReviewed } = parse(reviewSchema, input);
    return this.write(actorId, slug, version, { action: decision, sponsorReviewed });
  }

  staffDraft(worker: AuthenticatedUser, slug: string, input: unknown, submit: boolean) {
    if (submit)
      return this.write(
        worker.id,
        slug,
        parse(submittedSchema, input).version,
        { action: 'submit' },
        worker,
      );
    const { version, ...draft } = parse(draftSchema.omit({ sponsor: true }), input);
    return this.write(worker.id, slug, version, { action: 'save', draft }, worker);
  }

  private write(
    actorId: string,
    slug: string,
    version: number,
    command: Command,
    worker?: AuthenticatedUser,
  ) {
    parse(slugSchema, slug);
    return this.db.client.$transaction(async (tx: PrismaTx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR UPDATE`;
      if (worker) {
        await authorizeAction(
          tx,
          worker,
          command.action === 'save' ? 'save_draft' : 'submit_draft',
          slug,
        );
      } else if (!(await hasCurrentAdminMembership(tx, actorId))) {
        throw new AppError('FORBIDDEN', 'Current administrator access required.', 403);
      }
      if (command.action !== 'save' && command.action !== 'submit') {
        await assertPrimaryAdmin(actorId, tx, this.config);
      }
      const now = new Date();
      let row: EditorialArticle | undefined;
      if (command.action === 'save' && version === 0) {
        [row] = await tx.editorialArticle.createManyAndReturn({
          data: [{ ...values(command.draft), slug, updatedAt: now }],
          skipDuplicates: true,
        });
      } else {
        const previous = await tx.editorialArticle.findUnique({ where: { slug } });
        if (!previous || previous.version !== version) throw stale();
        if (
          worker &&
          (previous.liveVersion !== null || previous.submittedAt || previous.sponsor !== null)
        )
          throw stale();
        [row] = await tx.editorialArticle.updateManyAndReturn({
          where: { slug, version },
          data: {
            ...values(changes(previous, command, now)),
            updatedAt: now,
            version: { increment: 1 },
          },
        });
      }
      if (!row) throw stale();
      await tx.editorialChange.create({
        data: { slug, version: row.version, action: command.action, actorId },
      });
      return document(row);
    });
  }

  // Search and related articles deliberately select only approved metadata.
  // Never search a pending revision or send sponsor targets in list responses.
  async guides(page: unknown, filters: unknown = {}): Promise<ArticlePage<PublishedGuide>> {
    const { window, match, category, limit } = pagination(page, filters);
    const where = {
      ...live,
      liveCategory: category,
      ...(match && { OR: [{ liveTitle: match }, { liveSummary: match }] }),
    };
    const db = this.db.client;
    const [rows, total] = await db.$transaction(
      [
        db.editorialArticle.findMany({
          where,
          orderBy: publicOrder,
          select: publicFields,
          skip: window.skip,
          take: limit,
        }),
        db.editorialArticle.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return { items: rows.map(publicItem), more: window.skip + rows.length < total, total };
  }

  async archive(value?: string) {
    const parsed = pageSchema.safeParse(value);
    if (!parsed.success) throw missing();
    const page = Number(parsed.data);
    const skip = (page - 1) * archiveSize;
    const rows = await this.db.client.editorialArticle.findMany({
      where: live,
      orderBy: publicOrder,
      skip,
      take: archiveSize + 1,
      select: { slug: true, liveTitle: true },
    });
    if (page > 1 && !rows.length) throw missing();
    return {
      page,
      skip,
      more: rows.length > archiveSize,
      items: rows
        .slice(0, archiveSize)
        .map((row) => ({ slug: slugSchema.parse(row.slug), title: row.liveTitle! })),
    };
  }

  async guide(slug: string) {
    if (!slugSchema.safeParse(slug).success) throw missing();
    const row = await this.db.client.editorialArticle.findFirst({
      where: { slug, ...live },
      select: {
        ...publicFields,
        liveBody: true,
        modifiedAt: true,
        liveVersion: true,
        liveSponsor: true,
      },
    });
    if (!row) throw missing();
    // The same compound order as the archive keeps every article reachable,
    // even when an entire category shares the same publication timestamp.
    const articles = this.db.client.editorialArticle;
    const [related, older] = await Promise.all([
      articles.findMany({
        where: { ...live, slug: { not: slug }, liveCategory: row.liveCategory },
        orderBy: publicOrder,
        select: publicFields,
        take: 3,
      }),
      articles.findFirst({
        where: {
          ...live,
          OR: [
            { publishedAt: { lt: row.publishedAt! } },
            { publishedAt: row.publishedAt!, slug: { gt: slug } },
          ],
        },
        orderBy: publicOrder,
        select: publicFields,
      }),
    ]);
    return {
      ...publicItem(row),
      body: row.liveBody!,
      publishedAt: row.publishedAt!,
      modifiedAt: row.modifiedAt!,
      sponsor: activeSponsor(row.liveSponsor, row.liveVersion, new Date()),
      related: related.map(publicItem),
      older: older ? publicItem(older) : undefined,
    };
  }

  async sitemap() {
    return this.db.client.editorialArticle.findMany({
      where: live,
      orderBy: publicOrder,
      take: 50_000,
      select: { slug: true, modifiedAt: true },
    });
  }
}
