import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, RotateCcw, Search } from 'lucide-react';
import { lookupRequest, type LookupResult } from './lookupApi';

interface RequestLookupCardProps {
  lang: 'ar' | 'en';
  onOpen: (publicCode: string) => void;
}

type LookupState = LookupResult | { status: 'idle' | 'loading' };
const copy = {
  ar: {
    code: 'رقم الطلب',
    search: 'بحث',
    loading: 'جارٍ البحث عن الطلب…',
    open: 'فتح الطلب',
    clear: 'تغيير الرقم',
    retry: 'إعادة المحاولة',
    empty: 'لم نعثر على طلب بهذا الرقم.',
    bad_request: 'تحقّق من رقم الطلب. يبدأ بحرف R ويحتوي على 9 محارف.',
    unauthorized: 'انتهت الجلسة. سجّل الدخول مجددًا.',
    forbidden: 'ليست لديك صلاحية الاطلاع على هذا الطلب.',
    error: 'تعذّر تحميل الطلب. حاول مرة أخرى.',
  },
  en: {
    code: 'Request code',
    search: 'Search',
    loading: 'Looking up request…',
    open: 'Open request',
    clear: 'Change code',
    retry: 'Retry',
    empty: 'No request found with this code.',
    bad_request: 'Check the request code. It starts with R and has 9 characters.',
    unauthorized: 'Your session expired. Sign in again.',
    forbidden: 'You do not have permission to view this request.',
    error: 'Could not load the request. Try again.',
  },
};

export function RequestLookupCard({ lang, onOpen }: RequestLookupCardProps) {
  const t = copy[lang];
  const [input, setInput] = useState('');
  const [result, setResult] = useState<LookupState>({ status: 'idle' });
  const active = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const busy = result.status === 'loading';
  const failed = ['bad_request', 'forbidden', 'unauthorized', 'error'].includes(result.status);
  useEffect(() => () => active.current?.abort(), []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || !input.trim()) return;
    const controller = new AbortController();
    active.current = controller;
    setResult({ status: 'loading' });
    try {
      const next = await lookupRequest(input, controller.signal);
      if (!controller.signal.aborted) setResult(next);
    } catch {
      if (!controller.signal.aborted) setResult({ status: 'error' });
    } finally {
      active.current = null;
    }
  }

  function edit(value: string) {
    setInput(value);
    setResult({ status: 'idle' });
  }

  return (
    <form
      className="mb-4 grid items-end gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-900 sm:grid-cols-[minmax(12rem,1fr)_auto] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      aria-label={t.search}
      onSubmit={search}
      aria-busy={busy}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <label className="flex flex-col gap-2 font-semibold">
        {t.code}
        <input
          className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 font-mono uppercase tracking-wide text-slate-900 focus-visible:outline-blue-600"
          ref={field}
          type="text"
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          placeholder="R278K4M2P"
          maxLength={64}
          aria-invalid={result.status === 'bad_request'}
          aria-describedby={messageId}
          disabled={busy}
          value={input}
          onChange={(event) => edit(event.target.value)}
        />
      </label>
      <div
        className="order-last text-sm sm:col-span-2"
        id={messageId}
        role={failed ? 'alert' : 'status'}
        aria-atomic="true"
      >
        {busy && <progress aria-label={t.loading} />}
        {result.status === 'success' ? (
          <div className="banner wrap">
            <bdi dir="ltr">{result.publicCode}</bdi>
            <strong className="ms-3">{lang === 'ar' ? 'عُثر على الطلب' : 'Request found'}</strong>
          </div>
        ) : (
          result.status !== 'idle' && <p className="formsub">{t[result.status]}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className="flex min-h-11 items-center gap-2 rounded-xl bg-blue-700 px-5 font-semibold text-white disabled:opacity-50"
          aria-busy={busy}
          disabled={busy || !input.trim()}
        >
          {failed ? <RotateCcw aria-hidden size={17} /> : <Search aria-hidden size={17} />}
          {failed ? t.retry : t.search}
        </button>
        {result.status === 'success' && (
          <button
            type="button"
            className="flex min-h-11 items-center gap-2 rounded-xl border border-blue-700 px-4 font-semibold"
            onClick={() => onOpen(result.publicCode)}
          >
            <ArrowUpRight aria-hidden size={17} />
            {t.open}
          </button>
        )}
        {result.status === 'empty' && (
          <button
            type="button"
            className="min-h-11 px-4 font-semibold underline"
            onClick={() => {
              edit('');
              field.current?.focus();
            }}
          >
            {t.clear}
          </button>
        )}
      </div>
    </form>
  );
}
