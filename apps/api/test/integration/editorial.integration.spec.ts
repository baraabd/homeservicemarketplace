import { Test } from '@nestjs/testing';
import { PrismaClient } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { EditorialService } from '../../src/modules/editorial/editorial.service';
import * as authorization from '../../src/modules/iam/authorization/current-admin';
import * as designation from '../../src/modules/iam/authorization/primary-admin';
import { fixturePrefix } from '../support/db-isolation';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const prefix = fixturePrefix('editorial');
const slug = prefix + 'pricing';
const publisher = prefix + 'publisher';
const writer = prefix + 'writer';
const draft = { title: 'فهم عرض السعر', summary: 'أجرة الكشف والمواد', body: 'كيف تقارن عرضين؟' };

run('PostgreSQL article publication', () => {
  it('pins approvals to a revision, keeps new edits private, and removes withdrawn guides everywhere', async () => {
    const db = new PrismaClient();
    const mod = await Test.createTestingModule({
      providers: [
        EditorialService,
        { provide: PrismaService, useValue: { client: db } },
        { provide: AppConfigService, useValue: { get: () => publisher } },
      ],
    }).compile();
    const service = mod.get(EditorialService);
    // Keep global role counts untouched in the shared CI database. HTTP tests
    // cover the guard chain. Here we exercise the real transaction and indexes.
    const membership = jest
      .spyOn(authorization, 'hasCurrentAdminMembership')
      .mockResolvedValue(true);
    const primary = jest.spyOn(designation, 'assertPrimaryAdmin').mockImplementation(async (id) => {
      if (id !== publisher) throw new Error('Primary only');
    });
    const clean = async () => {
      await db.editorialChange.deleteMany({ where: { slug } });
      await db.editorialArticle.deleteMany({ where: { slug } });
    };
    try {
      await clean();
      const create = () => service.save(writer, slug, { ...draft, version: 0 });
      expect(await create()).toMatchObject({ stage: 'draft', live: false, version: 1 });
      await expect(create()).rejects.toMatchObject({ status: 409 });
      await expect(service.guide(slug)).rejects.toMatchObject({ status: 404 });
      await service.submit(writer, slug, { version: 1 });
      const approve = (actor: string) =>
        service.review(actor, slug, { version: 2, decision: 'publish' });
      await expect(approve(writer)).rejects.toThrow('Primary only');
      const results = await Promise.allSettled([approve(publisher), approve(publisher)]);
      expect(results.filter((i) => i.status === 'fulfilled')).toHaveLength(1);
      expect(await service.guide(slug)).toMatchObject(draft);
      await service.save(writer, slug, {
        ...draft,
        version: 3,
        title: 'عنوان لم يعتمد',
        body: 'سرّي',
      });
      expect(await service.guide(slug)).toMatchObject(draft);
      expect((await service.guides(undefined)).items).toContainEqual({
        slug,
        title: draft.title,
        summary: draft.summary,
      });
      expect(await service.sitemap()).toContainEqual(expect.objectContaining({ slug }));
      await expect(approve(publisher)).rejects.toMatchObject({ status: 409 });
      await service.review(publisher, slug, { version: 4, decision: 'withdraw' });
      await expect(service.guide(slug)).rejects.toMatchObject({ status: 404 });
      expect((await service.guides(undefined)).items).not.toContainEqual(
        expect.objectContaining({ slug }),
      );
      expect(await service.sitemap()).not.toContainEqual(expect.objectContaining({ slug }));
      expect(await db.editorialChange.count({ where: { slug } })).toBe(5);
      membership.mockResolvedValue(false);
      await expect(service.save(writer, slug, { ...draft, version: 5 })).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      primary.mockRestore();
      membership.mockRestore();
      await clean();
      await db.$disconnect();
      await mod.close();
    }
  });
});
