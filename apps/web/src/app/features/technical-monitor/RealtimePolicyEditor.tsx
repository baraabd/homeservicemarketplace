import { useState, type FormEvent } from 'react';
import {
  Bell,
  BriefcaseBusiness,
  Clock3,
  EyeOff,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  DEFAULT_REALTIME_POLICY,
  isRealtimePolicy,
  type RealtimePolicy,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { statusOf, type useRealtimeMonitor } from '../../../lib/technical/realtime-monitor-api';
import { RealtimePolicyFields } from './RealtimePolicyFields';

type Section = Exclude<keyof RealtimePolicy, 'version'>;
const sections = {
  jobs: { ar: 'الطلبات والحجوزات', en: 'Requests and bookings', icon: BriefcaseBusiness },
  notifications: { ar: 'الإشعارات', en: 'Notifications', icon: Bell },
  chat: { ar: 'المحادثات', en: 'Conversations', icon: MessageCircle },
  capabilities: { ar: 'صلاحيات المهني', en: 'Provider permissions', icon: ShieldCheck },
  session: { ar: 'تجديد الجلسة', en: 'Session renewal', icon: Clock3 },
  resync: { ar: 'إعادة المزامنة', en: 'Resynchronization', icon: RefreshCw },
  offline: { ar: 'فقدان الاتصال', en: 'Connection loss', icon: WifiOff },
  background: { ar: 'التطبيق في الخلفية', en: 'Background activity', icon: EyeOff },
} satisfies Record<Section, { ar: string; en: string; icon: typeof Bell }>;
const keys = Object.keys(sections) as Section[];

function changed(a: RealtimePolicy, b: RealtimePolicy) {
  return keys.filter((key) =>
    Object.entries(a[key]).some(([field, value]) => Reflect.get(b[key], field) !== value),
  );
}

interface Props {
  policy: RealtimePolicy;
  update: ReturnType<typeof useRealtimeMonitor>['update'];
  stale: boolean;
}

export function RealtimePolicyEditor({ policy, update, stale }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [section, selectSection] = useState<Section>('jobs');
  const [draft, setDraft] = useState<RealtimePolicy | null>(null);
  const [reason, setReason] = useState('');
  const value = draft ?? policy;
  const conflict = statusOf(update.error) === 409 || policy.version !== value.version;
  const valid = isRealtimePolicy(value);
  const edits = changed(value, policy);
  const ready =
    valid &&
    !stale &&
    !conflict &&
    !!edits.length &&
    reason.trim().length >= 8 &&
    !update.isPending;
  const current = sections[section];

  function setValue(next: RealtimePolicy) {
    if (!update.isIdle) update.reset();
    setDraft(changed(next, policy).length ? next : null);
  }

  function discard() {
    update.reset();
    setDraft(null);
    setReason('');
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    update.mutate(
      { policy: value, reason: reason.trim() },
      {
        onSuccess: () => {
          setDraft(null);
          setReason('');
        },
      },
    );
  }

  return (
    <form className="tm-card rt-policy" aria-labelledby="rt-policy-title" onSubmit={save}>
      <header className="tm-row tm-between">
        <h3 id="rt-policy-title">{ar ? 'إعدادات الاتصال' : 'Connection settings'}</h3>
        <span className="tm-badge">
          {ar ? 'الإصدار' : 'Version'} {policy.version}
        </span>
      </header>
      <p className="tm-muted">
        {ar
          ? 'تسري التغييرات على جميع التطبيقات دون إعادة تشغيل الخادم. يتطلب الاتصال اللحظي تفعيل Socket.IO على الخادم.'
          : 'Changes apply across applications without restarting the server. Live delivery requires Socket.IO to be enabled on the server.'}
      </p>
      <div className="rt-editor">
        <div
          className="rt-categories"
          role="group"
          aria-label={ar ? 'أقسام الإعدادات' : 'Settings sections'}
        >
          {keys.map((key) => {
            const item = sections[key];
            return (
              <button
                type="button"
                key={key}
                aria-pressed={section === key}
                aria-controls="rt-controls"
                disabled={!valid && section !== key}
                onClick={() => selectSection(key)}
              >
                <item.icon size={17} aria-hidden="true" />
                {item[lang]}
                {edits.includes(key) && (
                  <span className="rt-dot" aria-label={ar ? 'معدّل' : 'Edited'} />
                )}
              </button>
            );
          })}
        </div>
        <div className="rt-controls" id="rt-controls">
          <label className="tm-field rt-mobile-select">
            {ar ? 'قسم الإعدادات' : 'Settings section'}
            <select
              className="tm-input"
              value={section}
              disabled={!valid}
              onChange={(e) => selectSection(e.target.value as Section)}
            >
              {keys.map((key) => (
                <option key={key} value={key}>
                  {sections[key][lang]}
                </option>
              ))}
            </select>
          </label>
          <div className="tm-row tm-between">
            <h4 className="tm-row">
              <current.icon size={20} aria-hidden="true" />
              {current[lang]}
            </h4>
            <button
              type="button"
              className="tm-button"
              disabled={conflict || update.isPending}
              onClick={() => setValue({ ...value, [section]: DEFAULT_REALTIME_POLICY[section] })}
            >
              <RotateCcw aria-hidden="true" size={15} />
              {ar ? 'استعادة افتراضي القسم' : 'Section defaults'}
            </button>
          </div>
          <fieldset className="rt-fields" disabled={conflict || update.isPending}>
            <RealtimePolicyFields section={section} value={value} onChange={setValue} />
          </fieldset>
          {!valid && (
            <p role="alert" className="tm-error">
              {ar
                ? 'راجع حدود الأوقات وأدخل أعدادًا صحيحة قبل الانتقال إلى قسم آخر.'
                : 'Enter whole numbers within the allowed ranges before changing sections.'}
            </p>
          )}
          <div className="rt-confirm">
            {conflict ? (
              <p className="tm-warning" role="alert">
                {ar
                  ? 'تغيّرت الإعدادات منذ بداية التحرير. احتفظ بنسخة من تعديلاتك ثم افتح الإصدار الأحدث.'
                  : 'The policy changed while you were editing. Note your changes before loading the latest version.'}
              </p>
            ) : (
              <>
                <label className="tm-field">
                  {ar ? 'سبب التعديل' : 'Reason for change'}
                  <input
                    className="tm-input"
                    dir="auto"
                    required
                    minLength={8}
                    maxLength={300}
                    value={reason}
                    disabled={update.isPending}
                    aria-describedby="rt-reason-hint"
                    onChange={(e) => {
                      setReason(e.target.value);
                      if (update.isSuccess) update.reset();
                    }}
                  />
                </label>
                <p className="tm-muted" id="rt-reason-hint">
                  {ar
                    ? 'سيظهر السبب في سجل التعديلات. اكتب 8 إلى 300 حرف دون بيانات حساسة.'
                    : 'The change log shows this reason. Enter 8–300 characters without sensitive data.'}
                </p>
                {!!edits.length && (
                  <p className="rt-edits">
                    {ar ? 'التعديلات المعلّقة' : 'Pending changes'} ·{' '}
                    {edits.map((key) => sections[key][lang]).join(ar ? '، ' : ', ')}
                  </p>
                )}
                {update.isSuccess && (
                  <p className="tm-success" role="status">
                    {ar ? 'حُفظت إعدادات الاتصال.' : 'Connection settings saved.'}
                  </p>
                )}
                {update.isError && (
                  <p className="tm-error" role="alert">
                    {ar
                      ? 'تعذّر حفظ التعديل. تحقّق من القيم وأعد المحاولة.'
                      : 'Could not save your changes. Check the values and retry.'}
                  </p>
                )}
              </>
            )}
            <div className="tm-row">
              {conflict ? (
                <button
                  className="tm-button"
                  type="button"
                  disabled={policy.version === value.version}
                  onClick={discard}
                >
                  {ar ? 'تجاهل المسودة وفتح الإصدار الأحدث' : 'Discard draft and load latest'}
                </button>
              ) : (
                <>
                  <button className="tm-button tm-button-primary" type="submit" disabled={!ready}>
                    <Save size={17} aria-hidden="true" />
                    {update.isPending
                      ? ar
                        ? 'جارٍ الحفظ…'
                        : 'Saving…'
                      : ar
                        ? 'حفظ وتطبيق'
                        : 'Save and apply'}
                  </button>
                  {(!!draft || !!reason) && (
                    <button
                      className="tm-button"
                      type="button"
                      disabled={update.isPending}
                      onClick={discard}
                    >
                      {ar ? 'تجاهل التعديلات' : 'Discard changes'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
