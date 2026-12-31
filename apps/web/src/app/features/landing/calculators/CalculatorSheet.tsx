import { useState } from 'react';
import { ArrowRight, Check, Copy, RotateCcw } from 'lucide-react';
import { ServiceArtwork } from '../../../components/home/ServiceArtwork';
import { useLang } from '../../../i18n/LanguageContext';
import type { SearchPage } from '../search-identity';
import { estimateNotes, quantity } from './display';
import { evaluate, groupNames, parseInput, validField, type Calculator } from './model';
import { useCalculatorRequest } from './request';

function CopyEstimate({ notes, ar }: { notes: string; ar: boolean }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(notes);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }
  return (
    <>
      <button type="button" className="calc-copy" onClick={() => void copy()}>
        {status === 'copied' ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
        <span aria-live="polite">
          {status === 'copied'
            ? ar
              ? 'تم نسخ التقدير'
              : 'Estimate copied'
            : ar
              ? 'نسخ التقدير'
              : 'Copy estimate'}
        </span>
      </button>
      {status === 'failed' && (
        <label>
          {ar
            ? 'تعذّر النسخ التلقائي. حدّد النص لنسخه.'
            : 'Copy unavailable. Select the text to copy it.'}
          <textarea readOnly value={notes} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}

export function CalculatorSheet({ spec, page }: { spec: Calculator; page: SearchPage }) {
  const ar = useLang().lang === 'ar';
  const i = ar ? 0 : 1;
  const request = useCalculatorRequest(spec.service);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const fields = Object.entries(spec.fields);
  const raw = (key: string) => edits[key] ?? String(spec.fields[key].initial);
  const values = Object.fromEntries(fields.map(([key, f]) => [key, parseInput(raw(key), f)]));
  const { metrics, error, invalidField } = evaluate(spec, values);
  const notes = estimateNotes(spec, values, metrics, ar);
  const example = fields.every(([key, f]) => values[key] === f.initial);
  const canRequest = Boolean(notes && !request.disabled);
  return (
    <>
      <div className="calc-heading">
        <ServiceArtwork slug={spec.service} size={72} />
        <div>
          <span className="calc-kicker">{groupNames[spec.group][i]}</span>
          <h1>{page.heading}</h1>
          <p>{page.description}</p>
        </div>
      </div>
      <div className="calc-workspace">
        <section className="calc-inputs">
          <div>
            <h2>{ar ? 'القياسات والقيم' : 'Your inputs'}</h2>
            <button type="button" onClick={() => setEdits({})}>
              <RotateCcw size={16} aria-hidden />
              {ar ? 'استعادة المثال' : 'Reset example'}
            </button>
          </div>
          <p>
            {ar
              ? 'القيم الأولية أمثلة توضيحية. عدّلها وفق القياسات والأسعار لديك.'
              : 'Starting values are examples. Use your own measurements and prices.'}
          </p>
          <div className="calc-fields">
            {fields.map(([key, f]) => {
              const rangeError = !validField(f, values[key]);
              const invalid = rangeError || invalidField === key;
              const id = 'calc-' + key;
              return (
                <div key={key} className="calc-field">
                  <label htmlFor={id}>{f.label[i]}</label>
                  <div>
                    <input
                      id={id}
                      dir="ltr"
                      inputMode={f.integer ? 'numeric' : 'decimal'}
                      autoComplete="off"
                      aria-invalid={invalid}
                      aria-describedby={id + '-unit' + (invalid ? ' ' + id + '-error' : '')}
                      maxLength={16}
                      value={raw(key)}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setEdits({ ...edits, [key]: e.target.value })}
                    />
                    <bdi id={id + '-unit'}>{f.unit[i]}</bdi>
                  </div>
                  {invalidField === key && error && <small id={id + '-error'}>{error[i]}</small>}
                  {rangeError && (
                    <small id={id + '-error'}>
                      {f.integer
                        ? ar
                          ? 'عدد صحيح'
                          : 'Whole number'
                        : ar
                          ? 'حتى منزلتين عشريتين'
                          : 'Up to 2 decimals'}
                      {' · '}
                      <bdi dir="ltr">
                        {f.min} – {f.max}
                      </bdi>
                    </small>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        <section className="calc-result">
          <h2>
            {example ? (ar ? 'نتيجة المثال' : 'Example result') : ar ? 'تقديرك' : 'Your estimate'}
          </h2>
          <div aria-live="polite" aria-atomic="true">
            {error ? (
              <p>{error[i]}</p>
            ) : (
              <dl>
                {metrics.map((m) => (
                  <div key={m.label[1]}>
                    <dt>{m.label[i]}</dt>
                    <dd>
                      <bdi dir="ltr">{quantity(m.value, m.precision, ar)}</bdi>{' '}
                      <bdi>{m.unit[i]}</bdi>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <p>
            {ar
              ? 'النتيجة تقريبية. يمكنك تعديل الملخص في الطلب قبل نشره.'
              : 'This is an estimate. Edit the summary in your request before posting.'}
          </p>
          <button
            type="button"
            data-testid="calc-request"
            className="bm-button bm-orange"
            disabled={!canRequest}
            onClick={() => request.start(notes)}
          >
            {ar ? 'اطلب الخدمة بهذا التقدير' : 'Request service with estimate'}
            <ArrowRight className="bm-arrow" size={19} aria-hidden />
          </button>
          <small>
            {request.blocked
              ? ar
                ? 'لا يتيح هذا الحساب إرسال طلبات.'
                : 'This account cannot post requests.'
              : request.serviceLabel ||
                (!request.disabled &&
                  (ar ? 'اختر التخصص في الخطوة التالية' : 'Choose a service in the next step'))}
          </small>
          {notes && <CopyEstimate key={notes} notes={notes} ar={ar} />}
        </section>
      </div>
    </>
  );
}
