import { BadgePlus, Megaphone, Trash2 } from 'lucide-react';
import { ARTICLE_SPONSOR_LIMITS, type ArticleSponsor } from '@homeservicemarketplace/contracts';
import { useReportText } from '../admin-tracking/tracking-copy';
import { dateOrderInvalid, sponsorUrlValid, unsafeAdCopy } from './article-form';

const empty: ArticleSponsor = {
  name: '',
  text: '',
  cta: '',
  url: '',
  position: 'end',
  startDate: '',
  endDate: '',
};

interface Props {
  sponsor?: ArticleSponsor | null;
  locked: boolean;
  onChange: (value: ArticleSponsor | null) => void;
}

export default function SponsorPanel({ sponsor, locked, onChange }: Props) {
  const { t } = useReportText();
  const invalidUrl = !!sponsor?.url && !sponsorUrlValid(sponsor);
  const invalidRange = !!sponsor && dateOrderInvalid(sponsor);
  const field = (name: Exclude<keyof ArticleSponsor, 'position'>) => ({
    name: 'sponsor-' + name,
    value: sponsor?.[name] ?? '',
    required: true,
    readOnly: locked,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (sponsor && !locked) onChange({ ...sponsor, [name]: event.currentTarget.value });
    },
  });
  return (
    <section className="bm-ad-panel" aria-label={t('Sponsorship', 'الرعاية الإعلانية')}>
      <div className="bm-editor-actions bm-between">
        <h3>
          <Megaphone aria-hidden size={18} />
          {t('Sponsored placement', 'إعلان مدفوع')}
        </h3>
        {!locked && (
          <button
            type="button"
            className={sponsor ? 'danger' : undefined}
            onClick={() => onChange(sponsor ? null : empty)}
          >
            {sponsor ? <Trash2 aria-hidden size={16} /> : <BadgePlus aria-hidden size={16} />}
            {sponsor ? t('Remove ad', 'حذف الإعلان') : t('Add ad', 'إضافة إعلان')}
          </button>
        )}
      </div>
      {!sponsor ? (
        <p>
          {t(
            'No ad in this revision. One direct sponsorship is available per article.',
            'هذه النسخة بلا إعلان. يمكن إدراج إعلان واحد باتفاق مباشر مع المعلِن.',
          )}
        </p>
      ) : (
        <>
          <p>
            {t(
              'Marked as an ad for readers. Changes take effect after publication. Arrange payment with the advertiser separately.',
              'يظهر للقرّاء بوسم إعلان مدفوع. تسري التعديلات بعد النشر. تُتفق أجرة الإعلان مع المعلِن خارج المنصة.',
            )}
          </p>
          <div className="bm-form-pair">
            <label>
              {t('Advertiser', 'اسم المعلِن')}
              <input
                {...field('name')}
                dir="auto"
                minLength={2}
                maxLength={ARTICLE_SPONSOR_LIMITS.name}
              />
            </label>
            <label>
              {t('Ad position', 'موضع الإعلان')}
              <select
                value={sponsor.position}
                disabled={locked}
                onChange={(e) =>
                  onChange({ ...sponsor, position: e.target.value === 'mid' ? 'mid' : 'end' })
                }
              >
                <option value="mid">{t('Middle of article', 'وسط المقال')}</option>
                <option value="end">{t('End of article', 'نهاية المقال')}</option>
              </select>
            </label>
          </div>
          <label>
            {t('Ad text', 'نص الإعلان')}
            <textarea
              {...field('text')}
              dir="auto"
              minLength={8}
              maxLength={ARTICLE_SPONSOR_LIMITS.text}
              rows={3}
              aria-describedby="bm-ad-copy-hint"
            />
          </label>
          <small id="bm-ad-copy-hint">
            {t('8–180 characters. Use plain text only.', 'من ٨ إلى ١٨٠ حرفًا. استخدم نصًا عاديًا.')}
          </small>
          <label>
            {t('Button text', 'نص زر الإعلان')}
            <input
              {...field('cta')}
              dir="auto"
              minLength={2}
              maxLength={ARTICLE_SPONSOR_LIMITS.cta}
              placeholder={t('Explore the offer', 'اكتشف العرض')}
            />
          </label>
          {unsafeAdCopy(sponsor) && (
            <small role="alert">
              {t(
                'Ad fields accept single-line plain text without markup or hidden characters.',
                'اكتب كل حقل إعلاني في سطر واحد دون وسوم أو أحرف مخفيّة.',
              )}
            </small>
          )}
          <label>
            {t('Destination URL', 'رابط المعلِن')}
            <input
              {...field('url')}
              type="url"
              dir="ltr"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={invalidUrl}
              aria-describedby="bm-ad-url-hint"
              maxLength={ARTICLE_SPONSOR_LIMITS.url}
              placeholder="https://example.com/offer"
            />
          </label>
          <small id="bm-ad-url-hint" role={invalidUrl ? 'alert' : undefined}>
            {invalidUrl
              ? t(
                  'Enter a public HTTPS address without credentials or IP addresses.',
                  'أدخل رابط HTTPS عامًا باسم نطاق دون بيانات دخول أو عنوان IP.',
                )
              : t(
                  'Use the advertiser’s official HTTPS address.',
                  'استخدم رابط HTTPS الرسمي للمعلِن.',
                )}
          </small>
          <div className="bm-form-pair">
            <label>
              {t('First day', 'أول يوم للعرض')}
              <input
                {...field('startDate')}
                type="date"
                dir="ltr"
                aria-describedby="bm-ad-date-hint"
              />
            </label>
            <label>
              {t('Last day', 'آخر يوم للعرض')}
              <input
                {...field('endDate')}
                type="date"
                dir="ltr"
                min={sponsor.startDate || undefined}
                aria-invalid={invalidRange}
                aria-describedby="bm-ad-date-hint"
              />
            </label>
          </div>
          <small id="bm-ad-date-hint" role={invalidRange ? 'alert' : undefined}>
            {invalidRange
              ? t(
                  'The end date must be on or after the start date.',
                  'اختر تاريخ انتهاء يوافق تاريخ البدء أو يليه.',
                )
              : t(
                  'Both days included, Damascus time. The article remains public after the ad ends.',
                  'يشمل العرض يومي البداية والنهاية بتوقيت دمشق. يبقى المقال منشورًا بعد انتهاء الإعلان.',
                )}
          </small>
        </>
      )}
    </section>
  );
}
