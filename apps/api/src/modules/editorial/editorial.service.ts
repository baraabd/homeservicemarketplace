import { Injectable } from '@nestjs/common';
import {
  ARTICLE_LIMITS,
  ARTICLE_PAGE_SIZE,
  ARTICLE_SLUG,
  type ArticleDraft,
  type ArticlePage,
  type EditorialDocument,
  type EditorialItem,
  type PublishedGuide,
} from '@homeservicemarketplace/contracts';
import type { EditorialArticle, PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { assertPrimaryAdmin } from '../iam/authorization/primary-admin';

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
});
const reviewSchema = z.strictObject({
  version: z.int().positive(),
  decision: z.enum(['publish', 'return', 'withdraw']),
});
const submittedSchema = z.strictObject({ version: z.int().positive() });
const pageSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,4}$/u)
  .default('1');

const live = { publishedAt: { not: null } };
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
} as const;

export function toItem(row: Pick<EditorialArticle, keyof typeof summaryFields>): EditorialItem {
  return {
    slug: row.slug,
    title: row.title,
    version: row.version,
    live: !!row.publishedAt,
    stage: row.submittedAt ? 'review' : row.liveVersion === row.version ? 'published' : 'draft',
  };
}

function document(row: EditorialArticle): EditorialDocument {
  return { ...toItem(row), summary: row.summary, body: row.body };
}

function pagination(page: unknown) {
  return {
    skip: (Number(parse(pageSchema, page)) - 1) * ARTICLE_PAGE_SIZE,
    take: ARTICLE_PAGE_SIZE + 1,
  };
}

function pageResult<T>(items: T[]): ArticlePage<T> {
  return { items: items.slice(0, ARTICLE_PAGE_SIZE), more: items.length > ARTICLE_PAGE_SIZE };
}

type Command =
  | { action: 'save'; draft: ArticleDraft }
  | { action: 'submit' | 'publish' | 'return' | 'withdraw' };

export function changes(row: EditorialArticle, command: Command, now: Date) {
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
      return {
        submittedAt: null,
        publishedAt: row.publishedAt ?? now,
        modifiedAt: now,
        liveVersion: row.version + 1,
        liveTitle: row.title,
        liveSummary: row.summary,
        liveBody: row.body,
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
      };
  }
}

@Injectable()
export class EditorialService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async articles(page: unknown) {
    const rows = await this.db.client.editorialArticle.findMany({
      ...pagination(page),
      orderBy: [{ updatedAt: 'desc' }, { slug: 'asc' }],
      select: summaryFields,
    });
    return pageResult(rows.map(toItem));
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
    const { version, decision } = parse(reviewSchema, input);
    return this.write(actorId, slug, version, { action: decision });
  }

  private write(actorId: string, slug: string, version: number, command: Command) {
    parse(slugSchema, slug);
    return this.db.client.$transaction(async (tx: PrismaTx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR UPDATE`;
      if (!(await hasCurrentAdminMembership(tx, actorId))) {
        throw new AppError('FORBIDDEN', 'Current administrator access required.', 403);
      }
      if (command.action !== 'save' && command.action !== 'submit') {
        await assertPrimaryAdmin(actorId, tx, this.config);
      }
      const now = new Date();
      let row: EditorialArticle | undefined;
      if (command.action === 'save' && version === 0) {
        [row] = await tx.editorialArticle.createManyAndReturn({
          data: [{ slug, ...command.draft, updatedAt: now }],
          skipDuplicates: true,
        });
      } else {
        const previous = await tx.editorialArticle.findUnique({ where: { slug } });
        if (!previous || previous.version !== version) throw stale();
        [row] = await tx.editorialArticle.updateManyAndReturn({
          where: { slug, version },
          data: { ...changes(previous, command, now), updatedAt: now, version: { increment: 1 } },
        });
      }
      if (!row) throw stale();
      await tx.editorialChange.create({
        data: { slug, version: row.version, action: command.action, actorId },
      });
      return document(row);
    });
  }

  // The SQL completeness constraint guarantees the six public fields are
  // either present together or absent together. Draft columns are never fetched.
  async guides(page: unknown): Promise<ArticlePage<PublishedGuide>> {
    const rows = await this.db.client.editorialArticle.findMany({
      ...pagination(page),
      where: live,
      orderBy: [{ publishedAt: 'desc' }, { slug: 'asc' }],
      select: { slug: true, liveTitle: true, liveSummary: true },
    });
    return pageResult(
      rows.map(({ slug, liveTitle, liveSummary }) => ({
        slug,
        title: liveTitle!,
        summary: liveSummary!,
      })),
    );
  }

  async guide(slug: string) {
    if (!slugSchema.safeParse(slug).success) throw missing();
    const row = await this.db.client.editorialArticle.findFirst({
      where: { slug, ...live },
      select: {
        slug: true,
        liveTitle: true,
        liveSummary: true,
        liveBody: true,
        publishedAt: true,
        modifiedAt: true,
      },
    });
    if (!row) throw missing();
    return {
      slug,
      title: row.liveTitle!,
      summary: row.liveSummary!,
      body: row.liveBody!,
      publishedAt: row.publishedAt!,
      modifiedAt: row.modifiedAt!,
    };
  }

  async sitemap() {
    return this.db.client.editorialArticle.findMany({
      where: live,
      orderBy: [{ publishedAt: 'desc' }, { slug: 'asc' }],
      take: 50_000,
      select: { slug: true, modifiedAt: true },
    });
  }
}
