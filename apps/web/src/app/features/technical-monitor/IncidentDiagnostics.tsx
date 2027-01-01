import { ChevronDown, Network, Terminal } from 'lucide-react';
import type {
  TechnicalIncidentDetail,
  TechnicalIncidentOccurrence,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { diagnosticGuidance, technicalApplicationLabel, technicalDate } from './technical-copy';
import { TechnicalCopyButton } from './TechnicalCopyButton';
import './incident-diagnostics.css';

type Incident = Pick<
  TechnicalIncidentDetail,
  'route' | 'code' | 'occurrences' | 'hasMoreOccurrences'
>;

export function IncidentDiagnostics({ incident }: { incident: Incident }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <section className="tm-card tm-stack" aria-labelledby="incident-occurrences">
      <h3 id="incident-occurrences" className="font-bold">
        {ar ? 'تفاصيل الظهور الأخيرة' : 'Recent occurrences'}
      </h3>
      <p className="tm-muted">
        {ar
          ? 'نعرض مؤشرات تشخيصية فقط. لا تُحفظ رسائل المتصفح الأصلية أو رموز التحقق أو محتويات الطلبات أو الصور في التذكرة.'
          : 'Only diagnostic metadata is shown. Raw console messages, verification codes, request bodies and images are excluded.'}
      </p>
      <ol className="tm-evidence-list">
        {incident.occurrences.map((entry, index) => (
          <li key={entry.id}>
            <Occurrence incident={incident} entry={entry} latest={index === 0} />
          </li>
        ))}
      </ol>
      {incident.hasMoreOccurrences && (
        <p className="tm-muted">
          {ar
            ? 'تظهر أحدث الحالات هنا. يشمل العداد كل مرات الظهور.'
            : 'Only recent occurrences are shown. The counter includes all occurrences.'}
        </p>
      )}
    </section>
  );
}

function Occurrence({
  incident,
  entry,
  latest,
}: {
  incident: Incident;
  entry: TechnicalIncidentOccurrence;
  latest: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const browserError =
    incident.code === 'CLIENT_RUNTIME_ERROR' || incident.code === 'CLIENT_UNHANDLED_REJECTION';
  const ChannelIcon = browserError ? Terminal : Network;
  const data = entry.diagnostics;
  const server = entry.source === 'SERVER';
  const page = data?.page ?? (browserError ? incident.route : undefined);
  return (
    <details className="tm-evidence" open={latest}>
      <summary>
        <span className="tm-evidence-heading">
          <span className="tm-row">
            <span className="tm-muted">{ar ? 'التطبيق' : 'Application'}</span>
            <strong>{technicalApplicationLabel(entry.application, lang)}</strong>
            <span className="tm-badge">
              {server ? (ar ? 'الخادم' : 'Server') : ar ? 'المتصفح' : 'Browser'}
            </span>
          </span>
          <time className="tm-muted" dateTime={entry.createdAt} title={entry.createdAt}>
            {technicalDate(entry.createdAt, lang, 'medium')}
          </time>
        </span>
        <ChevronDown size={19} aria-hidden="true" />
      </summary>
      <div className="tm-evidence-body">
        {(!entry.application || entry.application === 'UNKNOWN') && (
          <p className="tm-muted">
            {ar
              ? 'لا تكفي البيانات المسجّلة لتحديد التطبيق الذي بدأ العملية.'
              : 'This occurrence has too little context to identify the originating app.'}
          </p>
        )}
        <h4 className="tm-row font-bold">
          <ChannelIcon size={17} aria-hidden="true" />
          {browserError
            ? ar
              ? 'أخطاء المتصفح (Console)'
              : 'Console'
            : ar
              ? 'الشبكة (Network)'
              : 'Network'}
        </h4>
        <dl className="tm-evidence-grid">
          {!browserError && (
            <Fact
              label={ar ? 'مسار الطلب' : 'Request path'}
              value={[data?.method, incident.route].filter(Boolean).join(' ')}
              wide
            />
          )}
          <Fact label={ar ? 'رمز الاستجابة' : 'HTTP status'} value={entry.statusCode} />
          <Fact
            label={ar ? 'المدة' : 'Duration'}
            value={data?.durationMs != null ? data.durationMs + ' ms' : undefined}
          />
          <Fact label={ar ? 'نوع الخطأ' : 'Error type'} value={data?.errorType} />
          <Fact label={ar ? 'الملف' : 'Script'} value={data?.script} />
          <Fact label={ar ? 'السطر' : 'Line'} value={data?.line} />
          <Fact label={ar ? 'العمود' : 'Column'} value={data?.column} />
          <Fact label={ar ? 'الصفحة' : 'Page'} value={page} wide />
          {data?.online != null && (
            <div>
              <dt>{ar ? 'حالة اتصال المتصفح' : 'Browser connectivity'}</dt>
              <dd>{data.online ? (ar ? 'متصل' : 'Online') : ar ? 'غير متصل' : 'Offline'}</dd>
            </div>
          )}
          <Fact label={ar ? 'العملية' : 'Operation'} value={entry.operation} />
          <Fact label={ar ? 'الخطوة' : 'Step'} value={entry.onboardingStep} />
          <Fact label={ar ? 'الإصدار' : 'Release'} value={entry.release} />
          <Fact label={ar ? 'رمز التشخيص' : 'Diagnostic code'} value={entry.diagnosticCode} wide />
          {entry.requestId && <Reference value={entry.requestId} server={server} />}
        </dl>
        <div className="tm-evidence-guide">
          <h4 className="font-bold">{ar ? 'خطوة الفحص المقترحة' : 'Suggested check'}</h4>
          <p>{diagnosticGuidance(incident.code, entry, lang)}</p>
        </div>
      </div>
    </details>
  );
}

function Fact({
  label,
  value,
  wide,
}: {
  label: string;
  value?: string | number | null;
  wide?: boolean;
}) {
  if (value == null) return null;
  return (
    <div className={wide ? 'tm-evidence-wide' : undefined}>
      <dt>{label}</dt>
      <dd>
        <bdi className="tm-code" dir="ltr">
          {value}
        </bdi>
      </dd>
    </div>
  );
}

// Browser reports can have a local event UUID even when the API never received the request.
function Reference({ value, server }: { value: string; server: boolean }) {
  const ar = useLang().lang === 'ar';
  return (
    <div className="tm-evidence-wide">
      <dt>
        {server ? (ar ? 'مرجع الطلب' : 'Request reference') : ar ? 'مرجع الحدث' : 'Event reference'}
      </dt>
      <dd className="tm-row">
        <bdi className="tm-code" dir="ltr">
          {value}
        </bdi>
        <TechnicalCopyButton
          value={value}
          label={ar ? 'نسخ المرجع' : 'Copy reference'}
          copiedLabel={ar ? 'تم نسخ المرجع.' : 'Reference copied.'}
          manualLabel={
            ar
              ? 'تعذّر النسخ. حدّد المرجع وانسخه يدويًا.'
              : 'Copy failed. Select and copy the reference manually.'
          }
        />
      </dd>
    </div>
  );
}
