import { MAX_ANNUAL_PRICE_SYP } from '@homeservicemarketplace/contracts';
import type { Selection } from './action-input';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_CATEGORY_LABELS,
  ARTICLE_LIMITS,
  ARTICLE_SLUG,
} from '../../../../../../packages/contracts/src/editorial';
import { TRACKING_DESTINATIONS } from '../../../../../../packages/contracts/src/tracking';
import { useLang } from '../../i18n/LanguageContext';

export function ActionFields({ action, item }: Selection) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const field = (key: string) => item?.fields.find((f) => f.label === key)?.value;
  if (action === 'save_draft')
    return (
      <>
        {!item && (
          <label className="st-field">
            {ar ? 'معرّف المقال بالإنجليزية' : 'Article slug'}
            <input
              name="slug"
              required
              dir="ltr"
              maxLength={ARTICLE_LIMITS.slug}
              placeholder="home-maintenance"
              pattern={ARTICLE_SLUG.source}
            />
          </label>
        )}
        <label className="st-field">
          {ar ? 'العنوان' : 'Title'}
          <input
            name="title"
            defaultValue={item?.title}
            dir="auto"
            required
            maxLength={ARTICLE_LIMITS.title}
          />
        </label>
        <label className="st-field">
          {ar ? 'التصنيف' : 'Category'}
          <select name="category" defaultValue={field('category')}>
            {ARTICLE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {ARTICLE_CATEGORY_LABELS[c][lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="st-field">
          {ar ? 'الملخص' : 'Summary'}
          <textarea
            name="summary"
            defaultValue={field('summary')}
            required
            dir="auto"
            maxLength={ARTICLE_LIMITS.summary}
          />
        </label>
        <label className="st-field">
          {ar ? 'نص المقال' : 'Article body'}
          <textarea
            rows={12}
            name="body"
            defaultValue={field('body')}
            required
            dir="auto"
            maxLength={ARTICLE_LIMITS.body}
          />
        </label>
      </>
    );
  if (action === 'create_link')
    return (
      <>
        <label className="st-field">
          {ar ? 'اسم الرابط' : 'Link name'}
          <input name="name" dir="auto" required minLength={3} maxLength={80} />
        </label>
        <div className="st-grid">
          <label className="st-field">
            {ar ? 'المصدر' : 'Source'}
            <input
              name="source"
              placeholder="instagram"
              dir="ltr"
              pattern="[a-zA-Z0-9_\-]{2,32}"
              required
            />
          </label>
          <label className="st-field">
            {ar ? 'الوسيط' : 'Medium'}
            <input
              name="medium"
              dir="ltr"
              placeholder="organic"
              required
              pattern="[a-zA-Z0-9_\-]{2,32}"
            />
          </label>
        </div>
        <label className="st-field">
          {ar ? 'وجهة الرابط' : 'Destination'}
          <select name="path" dir="ltr">
            {TRACKING_DESTINATIONS.map((path) => (
              <option key={path}>{path}</option>
            ))}
          </select>
        </label>
      </>
    );
  if (action === 'reply')
    return (
      <label className="st-field">
        {ar ? 'نص الرد' : 'Reply message'}
        <textarea name="message" rows={6} required maxLength={2000} dir="auto" />
      </label>
    );
  return (
    <>
      {action === 'settle' && (
        <>
          <label className="st-field">
            {ar ? 'مرجع التحويل في كشف الحساب' : 'Transaction reference on the statement'}
            <input
              name="transactionRef"
              required
              dir="ltr"
              minLength={3}
              maxLength={100}
              pattern="[A-Za-z0-9_.\/\-]{3,100}"
            />
          </label>
          <label className="st-field">
            {ar ? 'المبلغ بالليرة السورية' : 'Amount in SYP'}
            <input
              name="amountSyp"
              type="number"
              inputMode="numeric"
              step="1"
              min="1"
              max={MAX_ANNUAL_PRICE_SYP}
              required
              dir="ltr"
            />
          </label>
          <label className="st-field">
            {ar ? 'تاريخ الدفع بالتوقيت المحلي' : 'Local payment time'}
            <input name="paidAt" type="datetime-local" required step={1} />
          </label>
          <label className="st-choice">
            <input type="checkbox" name="verified" required />
            {ar
              ? 'طابقتُ التحويل مع كشف حساب الشركة.'
              : 'I verified this deposit against the company statement.'}
          </label>
        </>
      )}
      {action === 'ticket_context' && (
        <div className="st-notice">
          {ar
            ? 'يُسجّل سبب الاطّلاع. ينتهي عرض الملخص عند إغلاقه أو بعد عشر دقائق كحد أقصى.'
            : 'The reason is logged. The summary closes when dismissed or after ten minutes at most.'}
        </div>
      )}
      {[
        'close',
        'flag_event',
        'ticket_context',
        'settle',
        'approve',
        'request_correction',
      ].includes(action) && (
        <label className="st-field">
          {action === 'close'
            ? ar
              ? 'ملخص الحل لصاحب التذكرة'
              : 'Resolution for the requester'
            : action === 'request_correction'
              ? ar
                ? 'التصحيح المطلوب'
                : 'Requested change'
              : ar
                ? 'سبب الإجراء'
                : 'Reason for action'}
          <textarea
            name="reason"
            required
            minLength={12}
            maxLength={500}
            dir="auto"
            placeholder={ar ? 'اكتب ١٢ حرفًا على الأقل' : 'Use at least 12 characters'}
          />
        </label>
      )}
      {action === 'flag_event' && (
        <p>
          {ar
            ? 'يُسجّل السبب في سجل التدقيق ويصل تنبيه للمدير الرئيسي. تجنّب إدخال بيانات شخصية.'
            : 'The reason is audited. The primary administrator receives an alert. Omit personal data.'}
        </p>
      )}
      {action === 'escalate' && (
        <p>
          {ar
            ? 'يقرر صاحب التذكرة تقديم النزاع من حسابه.'
            : 'The requester decides whether to open the dispute.'}
        </p>
      )}
      {action === 'submit_draft' && (
        <p>
          {ar
            ? 'ستُرسل المسودة للمراجعة من المسؤول المخوّل بالنشر.'
            : 'Send the draft for an independent publication review.'}
        </p>
      )}
      {action === 'approve' && (
        <label className="st-choice">
          <input type="checkbox" required />
          {ar
            ? 'راجعتُ الإيصال والتسوية بصورة مستقلة.'
            : 'I independently reviewed the receipt and settlement.'}
        </label>
      )}
    </>
  );
}
