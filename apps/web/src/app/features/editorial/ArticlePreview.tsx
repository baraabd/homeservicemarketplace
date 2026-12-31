import { Fragment } from 'react';
import { Clock3 } from 'lucide-react';
import {
  ARTICLE_CATEGORY_LABELS,
  articleReadMinutes,
  articleSponsorAfter,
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

export default function ArticlePreview({ draft }: { draft: EditorialDocument }) {
  const { t } = useReportText();
  const category = draft.category ?? 'planning';
  const sections = draft.body.trim().split(/\n\s*\n/u);
  const position = draft.sponsor && articleSponsorAfter(sections, draft.sponsor.position);

  return (
    <div className="bm-preview">
      <small>
        {t(
          'Private preview. Ads are shown here regardless of schedule. Links are inactive.',
          'معاينة خاصة. يظهر الإعلان هنا حتى خارج فترة العرض. الروابط معطّلة.',
        )}
      </small>
      <article dir="rtl" lang="ar">
        <img alt="" src={'/bamrak/journal/' + category + '.webp'} />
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
            {text.startsWith('## ') ? <h4>{text.slice(3)}</h4> : <p>{text}</p>}
            {draft.sponsor && index + 1 === position && <AdPreview ad={draft.sponsor} />}
          </Fragment>
        ))}
      </article>
    </div>
  );
}
