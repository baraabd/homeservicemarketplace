import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { BookOpenCheck, ChevronDown } from 'lucide-react';
import type { EditorialDocument } from '@homeservicemarketplace/contracts';
import { useReportText } from '../admin-tracking/tracking-copy';
import ArticlePreview from './ArticlePreview';
import { importGuide, prepareGuides, type ImportMode, type ImportResult } from './guide-import';
import './guide-import.css';

interface Props {
  openSlug: string;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onRefresh: () => void;
}

type Issue = 'load' | 'access' | 'limit' | 'error' | 'paused' | 'invalid';

function waitForSlot(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    const timer = setTimeout(done, delay);
    signal.addEventListener('abort', done, { once: true });
  });
}

export default function GuideImport({ openSlug, disabled, onBusyChange, onRefresh }: Props) {
  const { t, n } = useReportText();
  const [guides, setGuides] = useState<EditorialDocument[]>([]);
  const [preview, setPreview] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [current, setCurrent] = useState('');
  const [results, setResults] = useState<Record<string, ImportResult>>({});
  const [issue, setIssue] = useState<{ code: Issue; title?: string }>();
  const active = useRef<AbortController | null>(null);
  const nextAt = useRef(0);

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
      onBusyChange(false);
    },
    [onBusyChange],
  );

  const labels: Record<ImportResult, string> = {
    saved: t('Draft saved', 'حُفظت المسوّدة'),
    existing: t('Already saved', 'محفوظ سابقاً'),
    published: t('Published', 'نُشر'),
    live: t('Already published', 'منشور سابقاً'),
    protected: t('Existing revision protected', 'حُفظت النسخة الموجودة دون تغيير'),
    conflict: t('Changed during import', 'تغيّر أثناء الاستيراد'),
    open: t('Open in the editor', 'مفتوح في المحرّر'),
  };
  const notices: Record<Issue, string> = {
    load: t('Could not load the collection. Try again.', 'تعذّر تحميل المجموعة. حاول مجدداً.'),
    access: t('Access denied. Check your permissions.', 'تعذّر المتابعة. تحقّق من صلاحياتك.'),
    invalid: t(
      'The server rejected this article. Check its fields.',
      'رفض الخادم المقال. تحقّق من حقوله.',
    ),
    limit: t(
      'Too many requests. Wait a minute before resuming.',
      'طلبات كثيرة. انتظر دقيقة قبل الاستئناف.',
    ),
    error: t(
      'Import interrupted. Check your connection and resume.',
      'توقف الاستيراد. تحقّق من الاتصال ثم استأنف.',
    ),
    paused: t(
      'Paused. Choose an action to check progress and resume.',
      'توقف الاستيراد مؤقتاً. اختر الإجراء مجدداً للتحقق من التقدم والاستئناف.',
    ),
  };

  async function load() {
    if (loading || disabled) return;
    setLoading(true);
    setIssue(undefined);
    try {
      const { syrianGuides } = await import('./syrian-guides');
      setGuides(prepareGuides(syrianGuides));
    } catch {
      setIssue({ code: 'load' });
    } finally {
      setLoading(false);
    }
  }

  async function run(mode: ImportMode) {
    if (disabled || active.current || (mode === 'publish' && !confirm)) return;
    const controller = new AbortController();
    active.current = controller;
    setConfirm(false);
    setResults({});
    setIssue(undefined);
    onBusyChange(true);
    let title = '';
    try {
      for (const guide of guides) {
        title = guide.title;
        setCurrent(guide.slug);
        let outcome: ImportResult = 'open';
        if (guide.slug !== openSlug) {
          // One request per endpoint per guide. Keep even consecutive runs below 40/min.
          const wait = nextAt.current - Date.now();
          if (wait > 0) await waitForSlot(wait, controller.signal);
          if (controller.signal.aborted) break;
          try {
            outcome = await importGuide(guide, mode, controller.signal);
          } finally {
            nextAt.current = Date.now() + 1600;
          }
        }
        if (controller.signal.aborted) break;
        setResults((previous) => ({ ...previous, [guide.slug]: outcome }));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        const code =
          status === 401 || status === 403
            ? 'access'
            : status === 429
              ? 'limit'
              : status === 400
                ? 'invalid'
                : 'error';
        if (code === 'limit') nextAt.current = Date.now() + 60_000;
        setIssue({ code, title });
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (controller.signal.aborted) setIssue({ code: 'paused', title });
        setCurrent('');
        onBusyChange(false);
        onRefresh();
      }
    }
  }

  const busy = Boolean(current);
  const outcomes = Object.values(results);
  const existing = outcomes.filter((value) => value === 'existing' || value === 'live').length;
  const skipped = outcomes.filter((value) =>
    ['protected', 'conflict', 'open'].includes(value),
  ).length;
  const total = guides.length;
  const name = t('Syrian home service guides', 'أدلة الخدمات المنزلية في سوريا');

  return (
    <section className="bm-guide-import" aria-label={name}>
      <div className="bm-editor-actions bm-between">
        <h3>
          <BookOpenCheck aria-hidden size={19} />
          {name}
          {total > 0 && <span className="bm-category-tag">{n(total)}</span>}
        </h3>
        {!total ? (
          <button type="button" disabled={loading || disabled} onClick={load}>
            {loading ? t('Loading…', 'جارٍ التحميل…') : t('Preview collection', 'معاينة المجموعة')}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setGuides([]);
              setPreview('');
              setIssue(undefined);
              setConfirm(false);
              setResults({});
            }}
          >
            {t('Close collection', 'إغلاق المجموعة')}
          </button>
        )}
      </div>
      {total > 0 && (
        <>
          <p>
            {t(
              'Select a title to preview. Open articles, changed drafts, sponsored and withdrawn content are skipped.',
              'اختر عنواناً للمعاينة. سنتخطّى المقال المفتوح والنسخ المعدّلة والمسحوبة والمقالات التي تتضمن إعلاناً.',
            )}
          </p>
          <ol className="bm-import-list">
            {guides.map((guide, index) => {
              const selected = preview === guide.slug;
              const result = results[guide.slug];
              return (
                <li key={guide.slug}>
                  <button
                    type="button"
                    aria-expanded={selected}
                    onClick={() => setPreview(selected ? '' : guide.slug)}
                  >
                    <span>{n(index + 1)}</span>
                    <bdi lang="ar" dir="rtl">
                      {guide.title}
                    </bdi>
                    {current === guide.slug ? (
                      <small>{t('Processing…', 'جارٍ التحقق…')}</small>
                    ) : (
                      result && <small>{labels[result]}</small>
                    )}
                    <ChevronDown aria-hidden size={16} />
                  </button>
                  {selected && (
                    <div className="bm-import-preview">
                      <bdi dir="ltr">/guides/{guide.slug}</bdi>
                      <ArticlePreview draft={guide} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {(busy || outcomes.length > 0) && (
            <div role="status" className="bm-import-status">
              <progress
                max={total}
                value={outcomes.length}
                aria-label={t('Import progress', 'تقدم الاستيراد')}
              />
              <span>
                {t('Checked', 'تم التحقق من')} {n(outcomes.length)} / {n(total)}
              </span>
              <span>
                {t('Saved as drafts', 'مسوّدات جديدة')}{' '}
                {n(outcomes.filter((r) => r === 'saved').length)}
              </span>
              <span>
                {t('Newly published', 'نُشر حديثاً')}{' '}
                {n(outcomes.filter((r) => r === 'published').length)}
              </span>
              <span>
                {t('Already imported', 'سبق استيرادها')} {n(existing)}
              </span>
              <span>
                {t('Skipped', 'تم تخطّي')} {n(skipped)}
              </span>
            </div>
          )}
          {busy ? (
            <button type="button" onClick={() => active.current?.abort()}>
              {t('Pause import', 'إيقاف مؤقت')}
            </button>
          ) : confirm ? (
            <div
              className="bm-editor-confirm"
              role="group"
              aria-label={t('Confirm collection publication', 'تأكيد نشر المجموعة')}
            >
              <p>
                {t(
                  'Publish these guides publicly, including to search engines? This also resumes matching original drafts and submissions.',
                  'هل توافق على إتاحة مقالات المجموعة للعامة ومحركات البحث؟ يشمل ذلك استئناف نشر المسوّدات الأصلية والمقالات المرسلة للمراجعة المطابقة تماماً.',
                )}
              </p>
              <div className="bm-editor-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={disabled}
                  onClick={() => run('publish')}
                >
                  {t('Confirm and publish collection', 'تأكيد واعتماد نشر المجموعة')}
                </button>
                <button type="button" onClick={() => setConfirm(false)}>
                  {t('Cancel', 'إلغاء')}
                </button>
              </div>
            </div>
          ) : (
            <div className="bm-editor-actions">
              <button type="button" disabled={disabled} onClick={() => run('draft')}>
                {t('Import as drafts', 'استيراد كمسوّدات')}
              </button>
              <button
                type="button"
                disabled={disabled}
                className="primary"
                onClick={() => setConfirm(true)}
              >
                {t('Import and publish all', 'استيراد واعتماد ونشر الكل')}
              </button>
            </div>
          )}
        </>
      )}
      {issue && (
        <p role="alert">
          {notices[issue.code]} {issue.title && <bdi>{issue.title}</bdi>}
        </p>
      )}
    </section>
  );
}
