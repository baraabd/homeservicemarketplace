import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Route, Undo2, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import type { ActivityPerson } from '@homeservicemarketplace/contracts';
import { activityLabel, recordTitle } from './activity-labels';
import { useDetail } from './detail/detail-data';
import { areaPath, useActivityNavigation, type ActivityArea } from './navigation';

import { codeOf } from './code-of';
export function Avatar({ name, size }: { name: string; size?: 'sm' | 'lg' }) {
  const tones = ['purple', 'sky', 'sand', 'mint', 'pink', 'sea', 'indigo'];
  const tone = Array.from(name).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % tones.length;
  return (
    <span
      aria-hidden
      className={
        'avatar ' + tones[tone] + ' ' + (size === 'sm' ? 'tiny' : size === 'lg' ? 'large' : '')
      }
    >
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p.charAt(0))
        .join(' ')}
    </span>
  );
}
const tones: Record<string, string> = {
  ACTIVE: 'green',
  ACCEPTED: 'green',
  COMPLETED: 'green',
  RESOLVED: 'green',
  BID_ACCEPTED: 'green',
  SUSPENDED: 'red',
  LOCKED: 'red',
  OPEN: 'red',
  HIGH: 'red',
  URGENT: 'red',
  REJECTED: 'red',
  CANCELLED: 'red',
  PENDING_VERIFICATION: 'amber',
  PENDING: 'amber',
  IN_REVIEW: 'amber',
  REVIEWED: 'amber',
  DRAFT: 'amber',
  OPEN_FOR_BIDS: 'blue',
  BOOKED: 'blue',
  IN_PROGRESS: 'violet',
};
export function Status({ value }: { value: string }) {
  const { lang } = useDetail();
  return (
    <span className={'pill ' + (tones[value] ?? 'gray')}>
      {['ACTIVE', 'SUSPENDED', 'LOCKED', 'PENDING_VERIFICATION'].includes(value) && <i />}
      {activityLabel(value, lang)}
    </span>
  );
}

const zone = 'Asia/Damascus';
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
});
const dates = ['ar-EG-u-nu-latn', 'en-GB'].map((locale) =>
  [false, true].map(
    (full) =>
      new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        year: full ? 'numeric' : undefined,
        timeZone: zone,
      }),
  ),
);
export function Stamp({
  value,
  time = true,
  full = false,
}: {
  value: string | null;
  time?: boolean;
  full?: boolean;
}) {
  const { ar } = useDetail();
  const date = new Date(value ?? '');
  if (!value || !Number.isFinite(date.getTime())) return <>—</>;
  const now = new Date();
  const format = dates[ar ? 0 : 1];
  const day = localDay.format(date);
  const relative =
    day === localDay.format(now)
      ? ar
        ? 'اليوم'
        : 'Today'
      : day === localDay.format(now.getTime() - 86400000)
        ? ar
          ? 'أمس'
          : 'Yesterday'
        : null;
  const label = full ? format[1].format(date) : (relative ?? format[0].format(date));
  return (
    <time dateTime={value} title={format[1].format(date) + ' ' + clock.format(date)}>
      {label}
      {time && (ar ? '، ' : ', ')}
      {time && clock.format(date)}
    </time>
  );
}

export function PersonLink({
  person,
  sub,
  size,
}: {
  person: ActivityPerson;
  sub?: ReactNode;
  size?: 'sm' | 'lg';
}) {
  const { open } = useActivityNavigation();
  const { ar } = useDetail();
  const name = person.name || (ar ? 'حساب بلا اسم' : 'Unnamed account');
  const code =
    sub === undefined ? (
      <bdi className="code" dir="ltr">
        {codeOf(person)}
      </bdi>
    ) : (
      sub
    );
  const content = (
    <>
      <Avatar name={name} size={size} />
      <span className="stack">
        <b>{name}</b>
        {code && <small>{code}</small>}
      </span>
    </>
  );
  const id = person.publicCode || person.id;
  return id ? (
    <button
      type="button"
      className="person link"
      aria-label={name}
      onClick={() => open('users', id)}
    >
      {content}
    </button>
  ) : (
    <span className="person">{content}</span>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { ar } = useDetail();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prior = document.activeElement;
    if (el.showModal) el.showModal();
    else el.setAttribute('open', '');
    return () => {
      el.close?.();
      if (prior instanceof HTMLElement) prior.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      className={wide ? 'big' : ''}
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modalhead">
        <h2 id={id}>{title}</h2>
        <button
          className="btn only plain"
          type="button"
          aria-label={ar ? 'إغلاق' : 'Close'}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="modalbody">{children}</div>
    </dialog>
  );
}

export function BackLink() {
  const { lang, ar } = useDetail();
  const { back, area } = useActivityNavigation();
  const { state } = useLocation();
  const navigate = useNavigate();
  const previous: ActivityArea = state?.previousArea ?? area;
  const target =
    recordTitle(previous, state?.previousProfile ? 'profile' : undefined, state?.previousDetail)?.[
      lang
    ] ?? '';
  return (
    <div className="trail">
      <button type="button" className="btn plain" aria-label={ar ? 'رجوع' : 'Back'} onClick={back}>
        <Undo2 size={18} />
        {ar ? 'العودة إلى ' : 'Back to '}
        {target}
      </button>
      {state?.depth > 1 && (
        <button type="button" className="btn plain" onClick={() => navigate(areaPath('users'))}>
          <Route size={18} />
          {ar ? 'بداية المسار' : 'Start'}
        </button>
      )}
    </div>
  );
}
