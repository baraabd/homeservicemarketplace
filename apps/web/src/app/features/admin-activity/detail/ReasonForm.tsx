import { useId, useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import {
  isValidEntityCode,
  normalizeEntityCode,
  type ActivityAccessReason,
  type ActivityCase,
} from '@homeservicemarketplace/contracts';
import { normalizeDecimalDigits } from '@/lib/normalize-decimal-digits';
import { useDetail } from './detail-data';
import { DisplayCode } from './DetailPrimitives';
import type { useProtectedRead } from './use-protected-read';

type Reader = ReturnType<typeof useProtectedRead>;

const issues = {
  expired: [
    'انتهى إذن الاطلاع. اطلب إذنًا جديدًا لمتابعة القراءة.',
    'Access expired. Request a new review to continue.',
  ],
  denied: [
    'تعذّر منح الإذن. تحقق من صلاحياتك وارتباط المرجع بالسجل.',
    'Access denied. Check your permissions and the link to the reference.',
  ],
  invalid: ['تحقّق من مرجع المراجعة وشروط البحث.', 'Check the review reference and search terms.'],
  unavailable: ['تعذّر تحميل المحتوى. حاول مرة أخرى.', 'Could not load this content. Try again.'],
};

export function AccessProblem({ problem }: Pick<Reader, 'problem'>) {
  const { ar } = useDetail();
  return problem ? (
    <p role="alert" className="banner">
      {issues[problem][ar ? 0 : 1]}
    </p>
  ) : null;
}

interface Props {
  subject: { publicCode?: string };
  reader: Reader;
  cases: ActivityCase[];
  cancel: () => void;
}

export function ReasonForm({ subject, reader, cases, cancel }: Props) {
  const { ar } = useDetail();
  const options = useId();
  const [reason, setReason] = useState<ActivityAccessReason | ''>('');
  const [reference, setReference] = useState('');
  const dispute = reason === 'DISPUTE';
  const support = reason === 'SUPPORT' || reason === 'SAFETY';
  const raw = normalizeDecimalDigits(reference.trim()).replace(/^#/, '');
  const code = normalizeEntityCode(raw);
  const related =
    dispute && isValidEntityCode(code, 'dispute')
      ? cases.find((item) => item.publicCode === code)
      : undefined;
  // Both support and safety cases must be tied to a live support ticket.
  const clean = dispute || (support && isValidEntityCode(code, 'supportTicket')) ? code : raw;
  const valid = dispute
    ? !!related
    : /^[a-zA-Z0-9_-]{3,96}$/.test(clean) || (support && /^[1-9]\d?$/.test(clean));
  const referenceLabel = support
    ? ar
      ? 'رقم تذكرة الدعم'
      : 'Ticket number'
    : dispute
      ? ar
        ? 'النزاع المرتبط بالحجز'
        : 'Related dispute'
      : ar
        ? 'مرجع المراجعة'
        : 'Review reference';
  return (
    <form
      aria-busy={reader.busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && reason && !reader.busy)
          reader.unlock({ reason, reference: clean }, related?.id);
      }}
    >
      <div className="banner">
        <ShieldCheck aria-hidden size={19} />
        <span>
          {ar
            ? 'المحتوى متاح للقراءة فقط. لا يغيّر فتحه حالة القراءة لدى الطرفين.'
            : 'Read-only access does not change read receipts for either party.'}
        </span>
      </div>
      <label className="field">
        <span>
          {ar ? 'سبب الاطلاع على' : 'Reason for access to'} <DisplayCode item={subject} />
        </span>
        <span className="select">
          <select
            required
            disabled={reader.busy}
            aria-label={ar ? 'سبب الاطلاع' : 'Reason for access'}
            value={reason}
            onChange={(event) => {
              const next = event.target.value as ActivityAccessReason;
              setReason(next);
              setReference(
                next === 'DISPUTE' && cases.length === 1 ? (cases[0].publicCode ?? '') : '',
              );
            }}
          >
            <option value="">{ar ? 'اختر السبب' : 'Select a reason'}</option>
            {cases.length > 0 && (
              <option value="DISPUTE">{ar ? 'مراجعة نزاع' : 'Dispute review'}</option>
            )}
            <option value="SAFETY">{ar ? 'مراجعة بلاغ سلامة' : 'Safety incident'}</option>
            <option value="SUPPORT">{ar ? 'طلب دعم من أحد الطرفين' : 'Support ticket'}</option>
          </select>
          <ChevronDown size={16} aria-hidden />
        </span>
      </label>
      <label className="field">
        <span>{referenceLabel}</span>
        <input
          dir="ltr"
          type="text"
          disabled={!reason || reader.busy}
          maxLength={96}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder={referenceLabel}
          list={dispute && cases.length > 1 ? options : undefined}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
        {dispute && cases.length > 1 && (
          <datalist id={options}>
            {cases.map((item) => (
              <option key={item.id} value={item.publicCode}>
                {item.reason}
              </option>
            ))}
          </datalist>
        )}
      </label>
      <p className="formsub">
        {ar
          ? 'استخدم مرجعًا مرتبطًا بالمراجعة. يستمر الإذن 10 دقائق لهذا السجل وحده.'
          : 'Enter a related reference. Permission lasts 10 minutes for this record only.'}
      </p>
      <AccessProblem problem={reader.problem} />
      <div className="formfoot">
        <button type="button" className="btn" onClick={cancel}>
          {ar ? 'إلغاء' : 'Cancel'}
        </button>
        <button className="btn primary" type="submit" disabled={!valid || !reason || reader.busy}>
          {reader.busy
            ? ar
              ? 'جارٍ التحقق…'
              : 'Checking…'
            : reader.problem === 'unavailable'
              ? ar
                ? 'إعادة المحاولة'
                : 'Try again'
              : ar
                ? 'فتح للقراءة'
                : 'Open for review'}
        </button>
      </div>
    </form>
  );
}
