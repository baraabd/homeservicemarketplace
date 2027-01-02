import { useEffect, useState } from 'react';
import { Check, Minus, Play, Plus, Square } from 'lucide-react';
import type { AdminSettingFieldSchema } from '@homeservicemarketplace/contracts';
import city from '../../../assets/startup-city.svg';
import './splash-duration.css';

function duration(seconds: number, ar: boolean) {
  if (!seconds) return ar ? 'دون انتظار إضافي' : 'No extra wait';
  if (!ar) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  if (seconds === 1) return 'ثانية واحدة';
  if (seconds === 2) return 'ثانيتان';
  return `${seconds.toLocaleString('ar')} ثوانٍ`;
}

export function SplashDurationSetting({
  field,
  value,
  savedValue,
  lang,
  disabled,
  onChange,
}: {
  field: AdminSettingFieldSchema;
  value: unknown;
  savedValue: unknown;
  lang: string;
  disabled: boolean;
  onChange: (seconds: number) => void;
}) {
  const ar = lang === 'ar';
  const { min, max, default: initial } = field;
  if (typeof initial !== 'number' || min === undefined || max === undefined) return null;
  const valid = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  const saved = valid(savedValue) ? savedValue : initial;
  const seconds = valid(value) ? value : saved;
  const label = duration(seconds, ar);

  return (
    <section
      className="ar-splash ar-card"
      aria-labelledby="splash-heading"
      dir={ar ? 'rtl' : 'ltr'}
    >
      <div className="min-w-0 flex-1">
        <div className="ar-subheader">
          <h3 id="splash-heading" className="ar-heading">
            {ar ? 'مدة شاشة البدء' : 'Splash screen duration'}
          </h3>
          <span className="ar-badge">
            {ar ? 'المدة المحفوظة' : 'Saved'} · {duration(saved, ar)}
          </span>
        </div>
        <p id="splash-help" className="ar-muted py-3">
          {ar
            ? 'تُطبّق هذه المدة مرة واحدة عند تشغيل التطبيق أو فتح صفحة البداية في تبويب جديد. قد يبقى الشعار أطول حتى يكتمل التحميل.'
            : 'This minimum applies once per app launch or when opening the start page in a new tab. The logo may stay longer if loading takes more time.'}
        </p>
        <fieldset disabled={disabled} className="min-w-0">
          <legend className="sr-only">{ar ? 'تعديل المدة' : 'Adjust duration'}</legend>
          <div className="ar-subheader">
            <label htmlFor="splash-duration" className="font-semibold">
              {ar ? 'الحد الأدنى للعرض' : 'Minimum display time'}
            </label>
            <strong className="text-base" aria-live="polite">
              {label}
            </strong>
          </div>
          <div className="ar-splash-stepper">
            <button
              type="button"
              className="ar-button"
              aria-label={ar ? 'إنقاص ثانية' : 'Subtract one second'}
              disabled={seconds <= min}
              onClick={() => onChange(seconds - 1)}
            >
              <Minus size={18} aria-hidden />
            </button>
            <div className="relative">
              <input
                id="splash-duration"
                type="range"
                min={min}
                max={max}
                step={1}
                value={seconds}
                aria-valuetext={label}
                aria-describedby="splash-help"
                onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
              />
              <div className="ar-muted ar-splash-limits" aria-hidden="true">
                <span>{min}</span>
                <span>{max}</span>
              </div>
            </div>
            <button
              type="button"
              className="ar-button"
              aria-label={ar ? 'إضافة ثانية' : 'Add one second'}
              disabled={seconds >= max}
              onClick={() => onChange(seconds + 1)}
            >
              <Plus size={18} aria-hidden />
            </button>
          </div>
          <div className="ar-actions">
            <button
              className="ar-button"
              type="button"
              disabled={seconds === min}
              onClick={() => onChange(min)}
            >
              {duration(min, ar)}
            </button>
            <button
              className="ar-button"
              type="button"
              disabled={seconds === initial}
              onClick={() => onChange(initial)}
            >
              {ar ? 'الافتراضي' : 'Default'} · {duration(initial, ar)}
            </button>
          </div>
        </fieldset>
      </div>
      <SplashPreview key={seconds} seconds={seconds} ar={ar} />
    </section>
  );
}

function SplashPreview({ seconds, ar }: { seconds: number; ar: boolean }) {
  const [state, setState] = useState<'idle' | 'playing' | 'done'>('idle');
  const playing = state === 'playing';
  useEffect(() => {
    if (!playing) return;
    const timeout = window.setTimeout(() => setState('done'), seconds * 1000);
    return () => window.clearTimeout(timeout);
  }, [playing, seconds]);

  return (
    <div className="ar-splash-preview">
      <div className="ar-splash-stage" data-playing={playing} aria-hidden="true">
        <img className="startup-city" src={city} alt="" />
        {state === 'done' ? (
          <Check size={32} />
        ) : (
          <div className="startup-brand">
            <div className="startup-mark">
              <img src="/bamrak/mark.svg" width="110" height="110" alt="" />
            </div>
            <div className="startup-dots" dir="ltr">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        {playing && <span style={{ animationDuration: `${seconds}s` }} />}
      </div>
      <button
        type="button"
        className="ar-button"
        disabled={seconds === 0}
        onClick={() => setState(playing ? 'idle' : 'playing')}
      >
        {playing ? <Square size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        {playing
          ? ar
            ? 'إيقاف المعاينة'
            : 'Stop preview'
          : ar
            ? 'معاينة المدة'
            : 'Preview duration'}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === 'done' && (ar ? 'انتهت المعاينة' : 'Preview complete')}
      </span>
    </div>
  );
}
