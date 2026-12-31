import { useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ARTICLE_LIMITS,
  ARTICLE_SLUG,
  type ArticleDecision,
  type ArticlePage,
  type EditorialDocument,
  type EditorialItem,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import './editorial.css';

const endpoint = '/v1/admin/editorial/articles';
const empty: EditorialDocument = {
  slug: '',
  version: 0,
  stage: 'draft',
  live: false,
  title: '',
  summary: '',
  body: '',
};

type Action = 'save' | 'submit' | ArticleDecision;
interface Props {
  actorId: string;
  publisher: boolean;
}

export default function EditorialDesk() {
  const { user } = useAuth();
  const ar = useLang().lang === 'ar';
  if (!user?.roles.includes('admin'))
    return <p role="alert">{ar ? 'يلزم دور المدير.' : 'Administrator access required.'}</p>;
  return <Editor key={user.id} actorId={user.id} publisher={isPrimaryAdmin(user)} />;
}

function Editor({ actorId, publisher }: Props) {
  const ar = useLang().lang === 'ar';
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const states = {
    draft: t('Draft', 'مسوّدة'),
    review: t('In review', 'قيد المراجعة'),
    published: t('Published', 'منشور'),
  };
  const labels = {
    save: t('Save draft', 'حفظ المسوّدة'),
    submit: t('Submit for review', 'إرسال للمراجعة'),
    publish: t('Publish', 'نشر المقال'),
    return: t('Return to editing', 'إعادة للتحرير'),
    withdraw: t('Withdraw', 'سحب المقال'),
  };
  const messages = {
    save: t('Draft saved.', 'حُفظت المسوّدة.'),
    submit: t('Sent for review.', 'أُرسلت للمراجعة.'),
    publish: t('The article is now public.', 'نُشر المقال وأُضيف إلى خريطة الموقع.'),
    return: t('Ready for editing.', 'أُعيد المقال للتحرير.'),
    withdraw: t('Removed from the site and sitemap.', 'سُحب المقال من الموقع والخريطة.'),
  };
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(empty);
  const [saved, setSaved] = useState(empty);
  const [confirm, setConfirm] = useState<ArticleDecision | null>(null);
  const [message, setMessage] = useState('');
  const client = useQueryClient();
  const queryKey = ['editorial', actorId];
  const list = useQuery({
    queryKey: [...queryKey, page],
    queryFn: async ({ signal }) =>
      (await api.get<ArticlePage<EditorialItem>>(endpoint, { signal, params: { page } })).data,
    gcTime: 0,
    retry: false,
    staleTime: 0,
  });

  function select(row: EditorialDocument, notice = '') {
    setSaved(row);
    setDraft(row);
    setMessage(notice);
    setConfirm(null);
  }
  const action = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async (request: Action | { open: string }) => {
      if (typeof request === 'object') {
        return (await api.get<EditorialDocument>(endpoint + '/' + encodeURIComponent(request.open)))
          .data;
      }
      const { slug, title, summary, body, version } = draft;
      const path = endpoint + '/' + encodeURIComponent(slug);
      if (request === 'save')
        return (await api.put<EditorialDocument>(path, { title, summary, body, version })).data;
      if (request === 'submit')
        return (await api.post<EditorialDocument>(path + '/submit', { version })).data;
      return (await api.post<EditorialDocument>(path + '/review', { decision: request, version }))
        .data;
    },
    onMutate: () => {
      setMessage('');
      setConfirm(null);
    },
    onSuccess: (row, request) => {
      if (typeof request === 'object') return select(row);
      select(row, messages[request]);
      setPage(1);
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ['published-guides'] });
    },
  });
  const denied = (error: unknown) =>
    isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);
  if (denied(list.error) || denied(action.error))
    return <p role="alert">{t('Editorial access denied.', 'لا تملك صلاحية إدارة المقالات.')}</p>;
  const dirty = Object.keys(ARTICLE_LIMITS).some(
    (key) =>
      draft[key as keyof typeof ARTICLE_LIMITS] !== saved[key as keyof typeof ARTICLE_LIMITS],
  );
  const locked = draft.stage === 'review';
  const pending = action.isPending;
  const valid =
    ARTICLE_SLUG.test(draft.slug) &&
    [draft.title, draft.summary, draft.body].every((field) => field.trim());
  const switchTo = (slug?: string) => {
    if (dirty && !window.confirm(t('Discard your unsaved edits?', 'تجاهل التعديلات غير المحفوظة؟')))
      return;
    if (slug) action.mutate({ open: slug });
    else {
      action.reset();
      select(empty);
    }
  };
  const field = (name: keyof typeof ARTICLE_LIMITS) => ({
    name,
    value: draft[name],
    readOnly: locked || (name === 'slug' && !!draft.version),
    maxLength: ARTICLE_LIMITS[name],
    required: true,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft({ ...draft, [name]: event.currentTarget.value });
      setMessage('');
      setConfirm(null);
    },
  });
  const conflict = isAxiosError(action.error) && action.error.response?.status === 409;

  return (
    <section className="bm-editor" dir={ar ? 'rtl' : 'ltr'}>
      <header>
        <div>
          <h2>{t('Knowledge centre', 'مركز المعرفة')}</h2>
          <p>
            {t(
              'Write Arabic guides for home service customers. A primary administrator approves publication.',
              'أدلة عربية لطالبي الخدمات المنزلية. يعتمد الأدمن الرئيسي النشر بعد المراجعة.',
            )}
          </p>
        </div>
        <button type="button" onClick={() => switchTo()} disabled={pending}>
          {t('New article', 'مقال جديد')}
        </button>
      </header>
      <div className="bm-editor-grid">
        <aside aria-label={t('Articles', 'المقالات')}>
          {list.isPending && <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}
          {list.isError && (
            <button type="button" onClick={() => void list.refetch()}>
              {t('Retry loading articles', 'إعادة تحميل المقالات')}
            </button>
          )}
          {list.data?.items.length === 0 && <p>{t('No articles yet.', 'لا توجد مقالات بعد.')}</p>}
          {list.data?.items.map((row) => (
            <button
              type="button"
              className="bm-article-choice"
              key={row.slug}
              aria-current={row.slug === saved.slug ? 'true' : undefined}
              disabled={pending}
              onClick={() => switchTo(row.slug)}
            >
              <b lang="ar" dir="rtl">
                {row.title}
              </b>
              <small>{states[row.stage]}</small>
            </button>
          ))}
          <div className="bm-editor-actions">
            {page > 1 && (
              <button type="button" disabled={pending} onClick={() => setPage(page - 1)}>
                {t('Previous', 'السابق')}
              </button>
            )}
            {list.data?.more && (
              <button type="button" disabled={pending} onClick={() => setPage(page + 1)}>
                {t('Next', 'التالي')}
              </button>
            )}
          </div>
        </aside>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending && valid && dirty && !locked) action.mutate('save');
          }}
        >
          <fieldset disabled={pending}>
            <div className="bm-editor-actions">
              <strong>
                {states[draft.stage]}
                {dirty ? t(' • Unsaved', ' • لم يُحفظ') : ''}
              </strong>
              {saved.live && (
                <a
                  href={'/guides/' + encodeURIComponent(saved.slug)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('Open published version', 'مشاهدة النسخة المنشورة')}
                </a>
              )}
            </div>
            {saved.live && (saved.stage !== 'published' || dirty) && (
              <p>
                {t(
                  'The published version stays visible while you edit.',
                  'تبقى النسخة المنشورة متاحة حتى اعتماد التعديلات أو سحب المقال.',
                )}
              </p>
            )}
            <label>
              {t('Address under /guides/', 'معرّف رابط المقال')}
              <input
                {...field('slug')}
                dir="ltr"
                spellCheck={false}
                placeholder="compare-home-repair-offers"
              />
              <small>
                {t(
                  'Lowercase Latin letters, digits and hyphens. Permanent after saving.',
                  'أحرف إنجليزية صغيرة وأرقام تفصلها شرطات. يثبت الرابط بعد الحفظ.',
                )}
              </small>
            </label>
            <label>
              {t('Arabic title', 'عنوان المقال')}
              <input {...field('title')} lang="ar" dir="rtl" />
            </label>
            <label>
              {t('Search description', 'وصف نتيجة البحث')}
              <textarea {...field('summary')} lang="ar" dir="rtl" rows={2} />
              <small>
                {draft.summary.length} / {ARTICLE_LIMITS.summary}
              </small>
            </label>
            <label>
              {t('Article text', 'نص المقال')}
              <textarea {...field('body')} lang="ar" dir="rtl" rows={10} />
              <small>
                {t(
                  'Plain text. Leave an empty line between paragraphs. Exclude personal data.',
                  'نص عادي. افصل الفقرات بسطر فارغ وتجنّب البيانات الشخصية.',
                )}
              </small>
            </label>
            <div className="bm-editor-actions">
              {!locked && (
                <button type="submit" className="primary" disabled={!dirty || !valid}>
                  {labels.save}
                </button>
              )}
              {!dirty && draft.version > 0 && draft.stage === 'draft' && (
                <button type="button" onClick={() => action.mutate('submit')}>
                  {labels.submit}
                </button>
              )}
              {locked && publisher && (
                <>
                  <button type="button" className="primary" onClick={() => setConfirm('publish')}>
                    {labels.publish}
                  </button>
                  <button type="button" onClick={() => action.mutate('return')}>
                    {labels.return}
                  </button>
                </>
              )}
              {saved.live && publisher && (
                <button
                  type="button"
                  disabled={dirty}
                  className="danger"
                  onClick={() => setConfirm('withdraw')}
                >
                  {labels.withdraw}
                </button>
              )}
            </div>
            {confirm && (
              <div className="bm-editor-confirm" role="group">
                <p>
                  {confirm === 'publish'
                    ? t(
                        'Publish this exact content for everyone, including search engines?',
                        'نشر هذا المحتوى للعامة وإتاحته لمحركات البحث؟',
                      )
                    : t(
                        'Remove the live article and keep the draft? Search results may take longer to update.',
                        'سحب المقال والاحتفاظ بالمسوّدة؟ قد يتأخر تحديث نتائج البحث.',
                      )}
                </p>
                <div className="bm-editor-actions">
                  <button type="button" onClick={() => action.mutate(confirm)}>
                    {t('Confirm', 'تأكيد')}
                  </button>
                  <button type="button" onClick={() => setConfirm(null)}>
                    {t('Cancel', 'إلغاء')}
                  </button>
                </div>
              </div>
            )}
            {action.isError && (
              <p role="alert">
                {conflict
                  ? t(
                      'That address exists or the draft changed. Copy your edits before reloading the article.',
                      'الرابط مستخدم أو تغيّرت النسخة. انسخ تعديلاتك قبل إعادة فتح المقال.',
                    )
                  : t(
                      'Could not complete the action. Please try again.',
                      'تعذّر إتمام الإجراء. حاول مجددًا.',
                    )}
              </p>
            )}
            <div role="status">{pending ? t('Working…', 'جارٍ التنفيذ…') : message}</div>
          </fieldset>
        </form>
      </div>
    </section>
  );
}
