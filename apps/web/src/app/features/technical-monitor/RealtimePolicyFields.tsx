import { useId } from 'react';
import {
  isRealtimePolicy,
  REALTIME_POLICY_LIMITS,
  type RealtimePolicy,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';

type Section = Exclude<keyof RealtimePolicy, 'version'>;
interface FieldsProps {
  section: Section;
  value: RealtimePolicy;
  onChange(next: RealtimePolicy): void;
}

type BoundsKey = keyof typeof REALTIME_POLICY_LIMITS;
function Timing({
  label,
  bounds,
  value,
  set,
}: {
  label: string;
  bounds: BoundsKey;
  value: number;
  set(value: number): void;
}) {
  const hint = useId();
  const { lang } = useLang();
  const ms = bounds.endsWith('Ms');
  const unit = lang === 'ar' ? (ms ? 'مللي ثانية' : 'ثانية') : ms ? 'ms' : 's';
  const [min, max] = REALTIME_POLICY_LIMITS[bounds];
  const invalid = !Number.isInteger(value) || value < min || value > max;
  return (
    <label className="tm-field">
      {label}
      <input
        className="tm-input"
        aria-label={label}
        aria-describedby={hint}
        type="number"
        dir="ltr"
        inputMode="numeric"
        step={1}
        min={min}
        max={max}
        required
        aria-invalid={invalid}
        value={Number.isFinite(value) ? value : ''}
        onChange={(event) => set(event.currentTarget.valueAsNumber)}
      />
      <small id={hint} className="tm-muted">
        <bdi>
          {min}–{max}
        </bdi>{' '}
        {unit}
      </small>
    </label>
  );
}

function Choice<T extends string>({
  disabled,
  label,
  value,
  options,
  set,
}: {
  disabled?: boolean;
  label: string;
  value: T;
  options: Record<T, string>;
  set(value: T): void;
}) {
  const name = useId();
  return (
    <fieldset className="rt-choices" disabled={disabled}>
      <legend>{label}</legend>
      {(Object.keys(options) as T[]).map((id) => (
        <label key={id}>
          <input
            type="radio"
            name={name}
            checked={value === id}
            value={id}
            onChange={() => set(id)}
          />
          {options[id]}
        </label>
      ))}
    </fieldset>
  );
}

export function RealtimePolicyFields({ section, value, onChange }: FieldsProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  function patch<K extends Section>(key: K, fields: Partial<RealtimePolicy[K]>) {
    onChange({ ...value, [key]: { ...value[key], ...fields } });
  }
  switch (section) {
    case 'jobs':
    case 'notifications':
    case 'chat': {
      const rule = value[section];
      return (
        <>
          <Choice
            label={ar ? 'طريقة التحديث' : 'Delivery mode'}
            disabled={!isRealtimePolicy(value)}
            value={rule.mode}
            options={{
              events: ar ? 'عند التغيير' : 'On change',
              hybrid: ar ? 'عند التغيير ودوريًا' : 'Events and polling',
              polling: ar ? 'دوريًا فقط' : 'Polling only',
            }}
            set={(mode) => patch(section, { mode })}
          />
          <p className="tm-muted">
            {rule.mode === 'events'
              ? ar
                ? 'عند استقرار الاتصال تصل التغييرات عبر Socket.IO. يبدأ التحديث الاحتياطي عند انقطاعه.'
                : 'While connected, Socket.IO delivers changes. Fallback polling starts if the connection drops.'
              : rule.mode === 'hybrid'
                ? ar
                  ? 'تصل التغييرات مباشرة ويُعاد فحص البيانات دوريًا.'
                  : 'Changes arrive immediately, with periodic checks for missed updates.'
                : ar
                  ? 'يقرأ التطبيق البيانات دوريًا. تبقى بقية الخدمات المتصلة متاحة.'
                  : 'The app checks at the chosen interval. Other live services remain available.'}
          </p>
          {section === 'chat' && rule.mode === 'events' && (
            <p className="tm-muted">
              {ar
                ? 'تُفحص صلاحية الرد في المحادثة المفتوحة القابلة للرد لأن مزايا الباقة قد تنتهي أثناء استخدامها.'
                : 'Open writable threads recheck reply access because a plan benefit may expire during the conversation.'}
            </p>
          )}
          {(rule.mode !== 'events' || section === 'chat') && (
            <Timing
              label={
                rule.mode === 'events'
                  ? ar
                    ? 'فاصل التحقق من صلاحية الرد'
                    : 'Reply permission check interval'
                  : ar
                    ? 'الفاصل بين القراءات'
                    : 'Polling interval'
              }
              bounds={section}
              value={rule.intervalSeconds}
              set={(intervalSeconds) => patch(section, { intervalSeconds })}
            />
          )}
        </>
      );
    }
    case 'capabilities':
      return (
        <>
          <Choice
            label={ar ? 'تغييرات الصلاحيات' : 'Permission changes'}
            value={value.capabilities.events ? 'live' : 'scheduled'}
            options={{
              live: ar ? 'فوري مع تحقق دوري' : 'Live with scheduled checks',
              scheduled: ar ? 'تحقق دوري فقط' : 'Scheduled checks only',
            }}
            set={(mode) => patch(section, { events: mode === 'live' })}
          />
          <p className="tm-muted">
            {ar
              ? 'يبقى التحقق الأمني الدوري إلزاميًا، ويعيد الخادم التحقق من الصلاحيات عند كل إجراء محمي.'
              : 'Periodic permission checks are mandatory. The server verifies each protected action.'}
          </p>
          <Timing
            label={ar ? 'فاصل التحقق الأمني' : 'Permission check interval'}
            bounds="capabilities"
            value={value.capabilities.intervalSeconds}
            set={(intervalSeconds) => patch(section, { intervalSeconds })}
          />
        </>
      );
    case 'session':
      return (
        <>
          <Choice
            label={ar ? 'توقيت تجديد الجلسة' : 'Refresh strategy'}
            disabled={!isRealtimePolicy(value)}
            value={value.session.proactive ? 'proactive' : 'onDemand'}
            options={{
              proactive: ar ? 'قبل انتهاء الرمز' : 'Before expiry',
              onDemand: ar ? 'عند الحاجة' : 'On demand',
            }}
            set={(mode) => patch(section, { proactive: mode === 'proactive' })}
          />
          <p className="tm-muted">
            {ar
              ? 'يتحكم هذا في موعد التحقق والتجديد. تبقى مدة صلاحية الرمز بيد الخادم.'
              : 'This sets refresh and check times. The server still determines token lifetime.'}
          </p>
          <div className="rt-times">
            {value.session.proactive && (
              <Timing
                label={ar ? 'مهلة ما قبل الانتهاء' : 'Lead time before expiry'}
                bounds="leadSeconds"
                value={value.session.leadSeconds}
                set={(leadSeconds) => patch(section, { leadSeconds })}
              />
            )}
            <Timing
              label={ar ? 'فاصل التحقق من الجلسة' : 'Session check interval'}
              bounds="verifySeconds"
              value={value.session.verifySeconds}
              set={(verifySeconds) => patch(section, { verifySeconds })}
            />
          </div>
        </>
      );
    case 'resync':
      return (
        <>
          <Choice
            label={ar ? 'نطاق المزامنة' : 'Recovery scope'}
            value={value.resync.mode}
            options={{
              affected: ar ? 'البيانات المتأثرة' : 'Affected data',
              all: ar ? 'جميع البيانات النشطة' : 'All active data',
            }}
            set={(mode) => patch(section, { mode })}
          />
          <p className="tm-muted">
            {ar
              ? 'بعد انقطاع الاتصال تُجمع طلبات المزامنة المتقاربة في قراءة واحدة لكل مورد.'
              : 'After a gap, nearby recovery requests are combined into one read per resource.'}
          </p>
          <Timing
            label={ar ? 'مهلة تجميع التحديثات' : 'Batching delay'}
            bounds="debounceMs"
            value={value.resync.debounceMs}
            set={(debounceMs) => patch(section, { debounceMs })}
          />
        </>
      );
    case 'offline':
      return (
        <>
          <p className="tm-muted">
            {ar
              ? 'عند فقد الاتصال اللحظي، تتباعد قراءات HTTP ومحاولات إعادة الاتصال تدريجيًا حتى الحد الأقصى.'
              : 'During an outage, fallback HTTP reads and connection attempts gradually slow down to the maximum interval.'}
          </p>
          <div className="rt-times">
            <Timing
              label={ar ? 'أول قراءة احتياطية' : 'First fallback read'}
              bounds="initialSeconds"
              value={value.offline.initialSeconds}
              set={(initialSeconds) => patch(section, { initialSeconds })}
            />
            <Timing
              label={ar ? 'أول محاولة اتصال' : 'First reconnect'}
              bounds="retrySeconds"
              value={value.offline.retrySeconds}
              set={(retrySeconds) => patch(section, { retrySeconds })}
            />
            <Timing
              label={ar ? 'أقصى فاصل' : 'Maximum interval'}
              bounds="maxSeconds"
              value={value.offline.maxSeconds}
              set={(maxSeconds) => patch(section, { maxSeconds })}
            />
          </div>
          {value.offline.maxSeconds < value.offline.initialSeconds && (
            <p className="tm-error" role="alert">
              {ar
                ? 'يجب ألا يقل أقصى فاصل عن مهلة القراءة الأولى.'
                : 'The maximum interval must cover the first fallback read.'}
            </p>
          )}
        </>
      );
    case 'background':
      return (
        <>
          <Choice
            label={ar ? 'عند إخفاء الصفحة' : 'When the page is hidden'}
            value={value.background.mode}
            options={{
              pause: ar ? 'إيقاف القراءات الدورية' : 'Pause polling',
              essential: ar ? 'العمليات الضرورية فقط' : 'Essential activity only',
            }}
            set={(mode) => patch(section, { mode })}
          />
          <p className="tm-muted">
            {ar
              ? 'حدّد مهلة استئناف التحديثات عند العودة للتطبيق لتقليل الطلبات أثناء تبديل النوافذ.'
              : 'A short delay when returning to the app limits requests while switching tabs.'}
          </p>
          <Timing
            label={ar ? 'مهلة الاستئناف' : 'Resume delay'}
            bounds="resumeDelayMs"
            value={value.background.resumeDelayMs}
            set={(resumeDelayMs) => patch(section, { resumeDelayMs })}
          />
        </>
      );
  }
}
