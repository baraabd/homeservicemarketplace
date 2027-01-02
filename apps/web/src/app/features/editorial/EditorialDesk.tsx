import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Eye, FilePenLine, Plus } from 'lucide-react';
import type {
  ArticleDecision,
  ArticlePage,
  EditorialDocument,
  EditorialItem,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { useReportText } from '../admin-tracking/tracking-copy';
import { hasEdits, newDraft, readyToSave, type DraftPatch } from './article-form';
import ArticleLibrary, { type LibraryFilters } from './ArticleLibrary';
import ArticlePreview from './ArticlePreview';
import DraftFields from './DraftFields';
import GuideImport from './GuideImport';
import NeighborhoodReview from './NeighborhoodReview';
import {
  articlePath,
  editorialEndpoint,
  lookupArticle,
  reviewArticle,
  saveArticle,
  submitArticle,
} from './editorial-api';
import './editorial.css';

type Action = 'save' | 'submit' | ArticleDecision;
interface Props {
  actorId: string;
  publisher: boolean;
}

export default function EditorialDesk() {
  const { user } = useAuth();
  const { t } = useReportText();
  if (!user?.roles.includes('admin'))
    return <p role="alert">{t('Administrator access required.', 'يلزم دور المدير.')}</p>;
  return <Editor key={user.id} actorId={user.id} publisher={isPrimaryAdmin(user)} />;
}

function Editor({ actorId, publisher }: Props) {
  const { dir } = useLang();
  const { t, n } = useReportText();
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
  const [filters, setFilters] = useState<LibraryFilters>({ page: 1 });
  const [draft, setDraft] = useState(newDraft);
  const [saved, setSaved] = useState(newDraft);
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<'publish' | 'withdraw' | null>(null);
  const [adReviewed, setAdReviewed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<Action | null>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const dirty = hasEdits(draft, saved);
  const locked = draft.stage === 'review';
  const client = useQueryClient();
  const queryKey = ['editorial', actorId];

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const list = useQuery({
    queryKey: [...queryKey, filters],
    queryFn: async ({ signal }) =>
      (await api.get<ArticlePage<EditorialItem>>(editorialEndpoint, { signal, params: filters }))
        .data,
    gcTime: 0,
    retry: false,
    staleTime: 0,
  });

  function select(row: EditorialDocument, success: Action | null = null) {
    setSaved(row);
    setDraft(row);
    setNotice(success);
    setPreview(false);
    setConfirm(null);
    setAdReviewed(false);
    if (!success) editorHeading.current?.focus();
  }
  const action = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async (request: Action | { open: string } | 'aleppoGuide') => {
      if (request === 'aleppoGuide') {
        const { aleppoAcGuide } = await import('./aleppo-ac-guide');
        const existing = await lookupArticle(aleppoAcGuide.slug);
        if (existing && existing.slug !== aleppoAcGuide.slug) throw new Error('Article mismatch');
        return existing ?? { ...newDraft, ...aleppoAcGuide };
      }
      if (typeof request === 'object')
        return (await api.get<EditorialDocument>(articlePath(request.open))).data;
      if (request === 'save') return saveArticle(draft);
      if (request === 'submit') return submitArticle(draft);
      return reviewArticle(draft, request, adReviewed);
    },
    onMutate: () => {
      setNotice(null);
      setConfirm(null);
    },
    onSuccess: (row, request) => {
      if (request === 'aleppoGuide') {
        // A preview never creates a record. Retain the server's version and stage
        // for existing articles, including revised or withdrawn copies.
        select(row.version ? row : newDraft);
        if (!row.version) setDraft(row);
        setPreview(true);
        return;
      }
      if (typeof request === 'object') return select(row);
      select(row, request);
      setFilters((previous) => ({ ...previous, page: 1 }));
      void client.invalidateQueries({ queryKey });
      if (request === 'publish' || request === 'withdraw')
        void client.invalidateQueries({ queryKey: ['published-guides'] });
    },
  });
  const denied = (error: unknown) =>
    isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);
  if (denied(list.error) || denied(action.error))
    return <p role="alert">{t('Editorial access denied.', 'لا تملك صلاحية إدارة المقالات.')}</p>;
  const pending = action.isPending || importing;
  const conflict = isAxiosError(action.error) && action.error.response?.status === 409;
  const canSave =
    !pending && !locked && dirty && readyToSave(draft) && !(conflict && saved.version > 0);
  function switchTo(slug?: string) {
    if (dirty && !window.confirm(t('Discard your unsaved edits?', 'تجاهل التعديلات غير المحفوظة؟')))
      return;
    if (slug) action.mutate({ open: slug });
    else {
      action.reset();
      select(newDraft);
    }
  }
  function update(patch: DraftPatch) {
    if (locked || pending) return;
    if (action.isError && !(conflict && saved.version > 0)) action.reset();
    setDraft({ ...draft, ...patch });
    setNotice(null);
    setConfirm(null);
    setAdReviewed(false);
  }

  return (
    <section className="bm-editor" dir={dir}>
      <header>
        <div>
          <h2>
            <BookOpen aria-hidden size={22} />
            {t('Blog editor', 'تحرير المدونة')}
          </h2>
          <p>
            {t(
              'Prepare an article, review its ad and send it to the primary administrator for publication.',
              'حضّر المقال وراجع إعلانه ثم أرسله إلى الأدمن الرئيسي لاعتماد النشر.',
            )}
          </p>
        </div>
        <button type="button" onClick={() => switchTo()} disabled={pending}>
          <Plus size={18} aria-hidden />
          {t('New article', 'مقال جديد')}
        </button>
      </header>
      {publisher && (
        <GuideImport
          openSlug={draft.slug}
          disabled={action.isPending}
          onBusyChange={setImporting}
          onRefresh={() => {
            void client.invalidateQueries({ queryKey });
            void client.invalidateQueries({ queryKey: ['published-guides'] });
          }}
        />
      )}
      {publisher && <NeighborhoodReview actorId={actorId} />}
      <div className="bm-editor-grid">
        <ArticleLibrary
          data={list.data}
          loading={list.isPending}
          failure={list.isError}
          pending={pending}
          filters={filters}
          selected={saved.slug}
          states={states}
          onSearch={setFilters}
          onOpen={switchTo}
          onRetry={() => void list.refetch()}
        />
        <form
          className="bm-document-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) action.mutate('save');
          }}
        >
          <fieldset disabled={pending}>
            <div className="bm-editor-actions bm-between">
              <h3 ref={editorHeading} tabIndex={-1}>
                <span className="bm-stage" data-stage={draft.stage}>
                  {states[draft.stage]}
                </span>
                {draft.version > 0 && (
                  <small>
                    {t('Revision ', 'النسخة ')}
                    {n(draft.version)}
                  </small>
                )}
                {dirty && <small>{t('Unsaved', 'لم يُحفظ')}</small>}
              </h3>
              <button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>
                {preview ? <FilePenLine size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
                {preview
                  ? t('Article fields', 'حقول المقال')
                  : t('Preview article', 'معاينة المقال')}
              </button>
            </div>
            {publisher && !draft.version && !dirty && !preview && (
              <div className="bm-editor-actions">
                <button type="button" onClick={() => action.mutate('aleppoGuide')}>
                  <BookOpen size={17} aria-hidden />
                  {t('Preview Aleppo AC moving guide', 'معاينة دليل نقل المكيّف في حلب')}
                </button>
              </div>
            )}
            {saved.live && (
              <div className="bm-editor-note">
                <a
                  href={'/guides/' + encodeURIComponent(saved.slug)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('Open published version', 'مشاهدة النسخة المنشورة')}
                </a>
                {(saved.stage !== 'published' || dirty) && (
                  <p>
                    {t(
                      'The published version and its ad schedule remain visible until approval or withdrawal.',
                      'تبقى النسخة المنشورة وجدول إعلانها ساريين حتى اعتماد التعديلات أو سحب المقال.',
                    )}
                  </p>
                )}
              </div>
            )}
            {preview ? (
              <ArticlePreview draft={draft} />
            ) : (
              <DraftFields draft={draft} update={update} />
            )}
            {locked && !publisher && (
              <p>
                {t(
                  'Awaiting review by the primary administrator.',
                  'بانتظار مراجعة الأدمن الرئيسي.',
                )}
              </p>
            )}
            <div className="bm-editor-actions bm-editor-tools">
              {!locked && (
                <button type="submit" className="primary" disabled={!canSave}>
                  {labels.save}
                </button>
              )}
              {!dirty && draft.version > 0 && draft.stage === 'draft' && (
                <button type="button" className="primary" onClick={() => action.mutate('submit')}>
                  {labels.submit}
                </button>
              )}
              {locked && publisher && (
                <>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setAdReviewed(false);
                      setConfirm('publish');
                    }}
                  >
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
            {confirm && publisher && (
              <div
                className="bm-editor-confirm"
                role="group"
                aria-label={t('Confirm decision', 'تأكيد القرار')}
              >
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
                {confirm === 'publish' && draft.sponsor && (
                  <>
                    <strong>
                      <bdi>{draft.sponsor.name}</bdi>
                    </strong>
                    <bdi dir="ltr">{draft.sponsor.url}</bdi>
                    <bdi dir="ltr">
                      {draft.sponsor.startDate} – {draft.sponsor.endDate}
                    </bdi>
                    <label className="bm-ad-check">
                      <input
                        type="checkbox"
                        checked={adReviewed}
                        onChange={(e) => setAdReviewed(e.target.checked)}
                      />
                      {t(
                        'I reviewed the ad, destination and dates and approve this sponsorship.',
                        'راجعت الإعلان والرابط وفترة العرض وأوافق على هذه الرعاية.',
                      )}
                    </label>
                  </>
                )}
                <div className="bm-editor-actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={confirm === 'publish' && !!draft.sponsor && !adReviewed}
                    onClick={() => action.mutate(confirm)}
                  >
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
                      'Could not complete the action. Check the fields and try again.',
                      'تعذّر إتمام الإجراء. تحقّق من الحقول وحاول مجددًا.',
                    )}
              </p>
            )}
            <div role="status">
              {pending ? t('Working…', 'جارٍ التنفيذ…') : notice && messages[notice]}
            </div>
          </fieldset>
        </form>
      </div>
    </section>
  );
}
