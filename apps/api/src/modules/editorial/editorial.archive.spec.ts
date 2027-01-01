import { GUIDES_PER_PAGE } from '@homeservicemarketplace/contracts';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { archiveDocument } from './editorial.archive';
import { EditorialService } from './editorial.service';

describe('Public article index', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    slug: 'article-' + i,
    liveTitle: 'عنوان ' + i,
  }));
  const findMany = jest.fn().mockResolvedValue(rows);
  const service = new EditorialService(
    { client: { editorialArticle: { findMany } } } as unknown as PrismaService,
    {} as AppConfigService,
  );

  it('links all thirty articles in journal order and all five pages without scripts', async () => {
    const html = archiveDocument(await service.archive());
    expect(findMany).toHaveBeenCalledWith({
      where: { publishedAt: { not: null } },
      select: { slug: true, liveTitle: true },
      orderBy: [{ publishedAt: 'desc' }, { slug: 'asc' }],
      skip: 0,
      take: expect.any(Number),
    });
    expect(Array.from(html.matchAll(/href="\/guides\/([^"]+)"/gu), (m) => m[1])).toEqual(
      rows.map((row) => row.slug),
    );
    for (let n = 2; n <= 5; n++) expect(html).toContain('href="/guides?page=' + n + '"');
    expect(html).not.toMatch(/page=(1|6)"|<script|rel="next"/u);
    expect(html).toContain('rel="canonical" href="https://bamrak.com/guides-archive"');
  });

  it('splits a large archive between journal pages without overlap and escapes titles', async () => {
    const size = 14 * GUIDES_PER_PAGE;
    const final = { slug: 'last', liveTitle: '<img src=x> & "test"' };
    findMany
      .mockResolvedValueOnce([...Array(size).fill(rows[0]), final])
      .mockResolvedValueOnce([final]);
    const html = archiveDocument(await service.archive('1'));
    expect(html).toContain('rel="next" href="/guides-archive/2"');
    expect(html).not.toContain('href="/guides/last"');
    const next = archiveDocument(await service.archive('2'));
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: size, take: size + 1 }),
    );
    expect(next).toContain('rel="prev" href="/guides-archive"');
    expect(next).toContain('href="/guides?page=15"');
    expect(next).toContain('href="/guides/last">&lt;img src=x&gt; &amp; &quot;test&quot;');
    expect(next).not.toContain('<img src=x>');
  });

  it('allows an empty first page but rejects invalid and out-of-range archive paths', async () => {
    for (const value of ['0', '-1', 'abc', '02', '100000'])
      await expect(service.archive(value)).rejects.toMatchObject({ status: 404 });
    expect(findMany).not.toHaveBeenCalled();
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(archiveDocument(await service.archive())).toContain('لا توجد مقالات');
    await expect(service.archive('2')).rejects.toMatchObject({ status: 404 });
  });
});
