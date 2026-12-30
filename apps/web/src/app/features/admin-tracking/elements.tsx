import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, ArrowRight, Inbox, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import type { UseQueryResult } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useLang } from '../../i18n/LanguageContext';
import { accessDenied } from './tracking-api';
import { useFilters } from './tracking-filters';
import { useReportText } from './tracking-copy';

export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useReportText();
  const status = isAxiosError(error) ? error.response?.status : undefined;
  return (
    <div role="alert" className="ar-banner ar-banner-danger tr-row">
      <AlertCircle size={18} aria-hidden />
      {accessDenied(error)
        ? t('Access denied. Check your permissions.', 'لا تملك صلاحية هذا الإجراء.')
        : status === 400
          ? t('Check the values and try again.', 'راجع القيم وحاول مجدداً.')
          : status === 409
            ? t(
                'The record changed or already exists. Refresh and check.',
                'تغيّر السجل أو أنه موجود مسبقاً. حدّث الصفحة وتحقق مجدداً.',
              )
            : status === 429
              ? t('Please wait before retrying.', 'انتظر قليلاً ثم أعد المحاولة.')
              : t(
                  'This request failed. Other reports may still be available.',
                  'تعذّر تنفيذ الطلب. قد تبقى التقارير الأخرى متاحة.',
                )}
      {retry && (
        <button className="ar-button" onClick={retry}>
          {t('Retry', 'إعادة المحاولة')}
        </button>
      )}
    </div>
  );
}

export function Result<T>({
  query,
  children,
  cards = false,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
  cards?: boolean;
}) {
  const { t } = useReportText();
  if (query.isError) return <Failure error={query.error} retry={() => void query.refetch()} />;
  if (query.isPending)
    return (
      <div
        role="status"
        aria-label={t('Loading data', 'تحميل البيانات')}
        className={cards ? 'tr-kpis' : 'tr-stack'}
      >
        {Array.from({ length: cards ? 8 : 3 }, (_, i) => (
          <span className="tr-skeleton" aria-hidden key={i} />
        ))}
      </div>
    );
  return <>{children(query.data)}</>;
}

export function Empty() {
  const { t } = useReportText();
  const { clear } = useFilters();
  return (
    <div className="tr-empty">
      <Inbox size={25} aria-hidden />
      <p>
        {t(
          'No matching records. Try another date range or clear filters.',
          'لا توجد نتائج مطابقة. غيّر الفترة أو امسح عوامل التصفية.',
        )}
      </p>
      <button className="ar-button" onClick={clear}>
        {t('Reset filters', 'إعادة ضبط الفلاتر')}
      </button>
    </div>
  );
}

export function DataTable({
  title,
  columns,
  children,
  next,
}: {
  title: string;
  columns: string[];
  children: ReactNode;
  next?: string | null;
}) {
  const { t } = useReportText();
  const { cursor, change } = useFilters();
  return (
    <>
      <div role="region" aria-label={title} className="tr-table" tabIndex={0}>
        <table aria-label={title}>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col} scope="col">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {next !== undefined && (next || cursor) && (
        <div className="tr-row tr-end">
          {cursor && (
            <button className="ar-button" onClick={() => change({ cursor: undefined })}>
              {t('First page', 'الصفحة الأولى')}
            </button>
          )}
          {next && (
            <button className="ar-button" onClick={() => change({ cursor: next, live: undefined })}>
              {t('Next page', 'الصفحة التالية')}{' '}
              <ArrowRight size={16} aria-hidden className="tr-arrow" />
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function Drawer({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const { dir, darkMode, lang } = useLang();
  const { t } = useReportText();
  const [trigger] = useState(() => document.activeElement);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="tr-scrim" />
        <Dialog.Content
          className={`admin-review tr-report tr-drawer${darkMode ? ' dark' : ''}`}
          dir={dir}
          lang={lang}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger instanceof HTMLElement && trigger.isConnected)
              trigger.focus({ preventScroll: true });
            else document.getElementById('admin-content')?.focus({ preventScroll: true });
          }}
        >
          <div className="tr-between tr-row">
            <Dialog.Title className="ar-heading">{title}</Dialog.Title>
            <Dialog.Close className="ar-button" aria-label={t('Close', 'إغلاق')}>
              <X size={18} aria-hidden />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Choice({
  title,
  value,
  options,
  onChange,
  all,
}: {
  title: string;
  value?: string;
  options: readonly string[];
  onChange: (value: string) => void;
  all?: string;
}) {
  const { label, t } = useReportText();
  return (
    <label>
      {title}
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all ?? t('All', 'الكل')}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {label(opt)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Keep keystrokes local. Commit a single URL update after a pause or blur. */
export function TextFilter({
  title,
  value = '',
  commit,
  max = 100,
}: {
  title: string;
  value?: string;
  commit: (value: string) => void;
  max?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const timeout = useRef<number>();
  const onSearch = useRef(commit);
  useEffect(() => {
    onSearch.current = commit;
  }, [commit]);
  useEffect(() => {
    if (input.current) input.current.value = value;
    return () => window.clearTimeout(timeout.current);
  }, [value]);
  const flush = () => {
    window.clearTimeout(timeout.current);
    const text = input.current?.value.trim() ?? '';
    if (text !== value) onSearch.current(text);
  };
  return (
    <label>
      {title}
      <input
        ref={input}
        type="search"
        defaultValue={value}
        maxLength={max}
        autoComplete="off"
        dir="auto"
        onBlur={flush}
        onKeyDown={(event) => {
          if (event.key === 'Enter') flush();
        }}
        onChange={() => {
          window.clearTimeout(timeout.current);
          timeout.current = window.setTimeout(flush, 350);
        }}
      />
    </label>
  );
}
