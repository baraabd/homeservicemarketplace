import { Fragment } from 'react';
import { Clock3 } from 'lucide-react';
import {
  ARTICLE_CATEGORY_LABELS,
  articleReadMinutes,
  articleSponsorAfter,
  guideArt,
  guidePictureAfter,
  guideSource,
  type ArticleSponsor,
  type EditorialDocument,
} from '@homeservicemarketplace/contracts';
import { sponsorUrlValid } from './article-form';
import { useReportText } from '../admin-tracking/tracking-copy';

function AdPreview({ ad }: { ad: ArticleSponsor }) {
  return (
    <section className="bm-ad-sample" aria-label="معاينة الإعلان">
      <small>
        إعلان مدفوع · <bdi>{ad.name || 'اسم المعلِن'}</bdi>
      </small>
      <p dir="auto">{ad.text || 'نص الإعلان'}</p>
      <div className="bm-editor-actions">
        <b dir="auto">{ad.cta || 'زر الإعلان'}</b>
        {sponsorUrlValid(ad) && <bdi dir="ltr">{new URL(ad.url).hostname}</bdi>}
      </div>
    </section>
  );
}

function PreviewBlock({ text }: { text: string }) {
  if (text.startsWith('## ')) return <h4>{text.slice(3)}</h4>;
  const source = guideSource(text);
  if (!source) return <p>{text}</p>;
  return (
    <p className="bm-preview-source">
      <bdi dir="ltr">{source}</bdi>
    </p>
  );
}

export default function ArticlePreview({ draft }: { draft: EditorialDocument }) {
  const { t } = useReportText();
  const category = draft.category ?? 'planning';
  const sections = draft.body.trim().split(/\n\s*\n/u);
  const position = draft.sponsor && articleSponsorAfter(sections, draft.sponsor.position);
  const art = guideArt(draft.slug);
  const pictureAfter = art && guidePictureAfter(sections);

  return (
    <div className="bm-preview">
      <small>
        {t(
          'Private preview. Ads are shown here regardless of schedule. Links are inactive.',
          'معاينة خاصة. يظهر الإعلان هنا حتى خارج فترة العرض. الروابط معطّلة.',
        )}
      </small>
      <article dir="rtl" lang="ar">
        <img
          alt={art?.coverAlt ?? ''}
          src={art?.cover ?? '/bamrak/journal/' + category + '.webp'}
        />
        <div className="bm-editor-actions">
          <span className="bm-category-tag">{ARTICLE_CATEGORY_LABELS[category].ar}</span>
          <small>
            <Clock3 size={14} aria-hidden /> {articleReadMinutes(draft.body).toLocaleString('ar')} د
            قراءة
          </small>
        </div>
        <h3>{draft.title || 'عنوان المقال'}</h3>
        <p className="bm-preview-summary">{draft.summary || 'وصف المقال'}</p>
        {sections.map((text, index) => (
          <Fragment key={index}>
            <PreviewBlock text={text} />
            {art && index + 1 === pictureAfter && (
              <figure>
                <img alt={art.insideAlt} src={art.inside} loading="lazy" decoding="async" />
                <figcaption>{art.caption}</figcaption>
              </figure>
            )}
            {draft.sponsor && index + 1 === position && <AdPreview ad={draft.sponsor} />}
          </Fragment>
        ))}
      </article>
    </div>
  );
}
