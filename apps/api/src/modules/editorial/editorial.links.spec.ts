import { guideDocument } from './editorial.documents';

const guide = {
  slug: 'aleppo-water-pressure',
  title: 'مياه المنازل في حلب',
  summary: 'وصول المياه إلى الطوابق العليا',
  body: 'وصول المياه إلى الطوابق العليا',
  publishedAt: new Date('2026-12-30T12:00:00Z'),
  modifiedAt: new Date('2026-12-30T12:00:00Z'),
};
const older = { slug: 'earlier', title: 'صيانة <خزان> & مضخة', summary: 'مياه المنزل' };

describe('Server-rendered guide navigation', () => {
  it('links supported cities and services independently without inventing city-service routes', () => {
    const html = guideDocument(guide);
    expect(html).toContain('href="/cities/aleppo">خدمات منزلية في حلب</a>');
    expect(html).toContain('href="/services/plumbing">التمديدات الصحية</a>');
    expect(html).not.toContain('href="/cities/aleppo/plumbing"');
    expect(guideDocument({ ...guide, slug: 'tartous-rain-drains' })).toContain(
      'href="/cities/tartus"',
    );
  });

  it('links the archive and blog even when a new article has no topic or recommendations', () => {
    const html = guideDocument({ ...guide, slug: 'unmapped' });
    expect(html).toContain('href="/guides"');
    expect(html).toContain('href="/guides-archive">فهرس جميع المقالات</a>');
    expect(html).not.toContain('class="topics"');
    expect(html).not.toContain('class="older"');
  });

  it('renders the older article with an escaped title only when its link is missing', () => {
    const html = guideDocument({ ...guide, older });
    expect(html).toContain(
      'href="/guides/earlier"><span>المقال الأقدم</span>صيانة &lt;خزان&gt; &amp; مضخة',
    );
    const included = guideDocument({ ...guide, older, related: [older] });
    expect(included.match(/href="\/guides\/earlier"/gu)).toHaveLength(1);
    expect(included).not.toContain('class="older"');
    expect(guideDocument({ ...guide, older: { ...older, slug: guide.slug } })).not.toContain(
      'class="older"',
    );
  });
});
