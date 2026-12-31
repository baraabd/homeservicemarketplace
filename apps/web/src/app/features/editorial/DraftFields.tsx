import {
  ARTICLE_CATEGORIES,
  ARTICLE_CATEGORY_LABELS,
  ARTICLE_LIMITS,
  ARTICLE_SLUG,
  articleReadMinutes,
  type ArticleCategory,
  type EditorialDocument,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { useReportText } from '../admin-tracking/tracking-copy';
import type { DraftPatch } from './article-form';
import SponsorPanel from './SponsorPanel';

interface Props {
  draft: EditorialDocument;
  update: (patch: DraftPatch) => void;
}

export default function DraftFields({ draft, update }: Props) {
  const { lang } = useLang();
  const { t, n } = useReportText();
  const locked = draft.stage === 'review';
  const invalidSlug = !!draft.slug && !ARTICLE_SLUG.test(draft.slug);
  const field = (name: keyof typeof ARTICLE_LIMITS) => ({
    name,
    value: draft[name],
    readOnly: locked || (name === 'slug' && !!draft.version),
    maxLength: ARTICLE_LIMITS[name],
    required: true,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [name]: event.currentTarget.value }),
  });
  return (
    <>
      <div className="bm-form-pair">
        <label>
          {t('Category', 'التصنيف')}
          <select
            value={draft.category ?? 'planning'}
            disabled={locked}
            onChange={(event) => update({ category: event.target.value as ArticleCategory })}
          >
            {ARTICLE_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {ARTICLE_CATEGORY_LABELS[value][lang]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Address under /guides/', 'معرّف رابط المقال')}
          <input
            {...field('slug')}
            dir="ltr"
            spellCheck={false}
            placeholder="compare-home-repair-offers"
            aria-invalid={invalidSlug}
            aria-describedby="bm-slug-hint"
          />
        </label>
      </div>
      <small id="bm-slug-hint" role={invalidSlug ? 'alert' : undefined}>
        {t(
          'Use lowercase Latin letters, digits and hyphens. The address stays fixed after saving.',
          'استخدم في الرابط أحرفًا إنجليزية صغيرة وأرقامًا تفصلها شرطات. يثبت الرابط بعد الحفظ.',
        )}
      </small>
      <label>
        {t('Arabic title', 'عنوان المقال')}
        <input {...field('title')} lang="ar" dir="rtl" />
      </label>
      <label>
        {t('Search description', 'وصف نتيجة البحث')}
        <textarea
          {...field('summary')}
          lang="ar"
          dir="rtl"
          rows={2}
          aria-describedby="bm-summary-count"
        />
      </label>
      <small id="bm-summary-count">
        <bdi>
          {n(draft.summary.length)} / {n(ARTICLE_LIMITS.summary)}
        </bdi>
      </small>
      <label>
        {t('Article text', 'نص المقال')}
        <textarea
          {...field('body')}
          lang="ar"
          dir="rtl"
          rows={10}
          aria-describedby="bm-body-hint"
        />
      </label>
      <small id="bm-body-hint">
        {t(
          'Leave a blank line between paragraphs. Start a heading with ## followed by a space. Exclude personal data.',
          'افصل الفقرات بسطر فارغ. ابدأ العنوان الفرعي بعلامتي ## ثم مسافة. تجنّب البيانات الشخصية.',
        )}
        {' · '}
        <bdi>
          {n(draft.body.length)} / {n(ARTICLE_LIMITS.body)}
        </bdi>
        {draft.body.trim() && (
          <>
            {' '}
            · {t('Reading time (min)', 'وقت القراءة بالدقائق')} {n(articleReadMinutes(draft.body))}
          </>
        )}
      </small>
      <SponsorPanel
        sponsor={draft.sponsor}
        locked={locked}
        onChange={(sponsor) => update({ sponsor })}
      />
    </>
  );
}
