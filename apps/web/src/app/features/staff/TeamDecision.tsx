import { useEffect, useState, useRef, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import type {
  StaffChangeInput,
  StaffDirectory,
  StaffMember,
  StaffRole,
} from '@homeservicemarketplace/contracts';
import {
  STAFF_ROLES,
  effectiveStaffPermissions,
  validStaffRoles,
} from '../../../../../../packages/contracts/src/staff';
import { extractAuthError } from '../../../lib/auth-error-code';
import { useAuth } from '../../../lib/auth-provider';
import { useLang } from '../../i18n/LanguageContext';
import { WorkSheet, StaffRoles, AccessList, Failure } from './shared';
import { localTime, nameByAction, nameByRole, decisionNotice } from './staff-copy';
import { saveDecision, type Decision } from './staff-api';
import { ContactField, ContactSummary, SignInMethod } from './TeamContacts';
import { checkTeamContacts } from './team-contact';

export type TeamIntent =
  | { action: 'invite'; member?: undefined }
  | { action: StaffChangeInput['action']; member: StaffMember };
function isScope(r: StaffRole) {
  return r.startsWith('dispute_');
}
function RolePicker({
  roles,
  onChange,
}: {
  roles: StaffRole[];
  onChange: (roles: StaffRole[]) => void;
}) {
  const ar = useLang().lang === 'ar';
  const scope = roles.find((role) => isScope(role) && role !== 'dispute_evidence');
  const scoped = roles.includes('support_agent') || roles.includes('operations_manager');
  function toggle(role: StaffRole) {
    const next = roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role];
    onChange(
      next.some((r) => r === 'support_agent' || r === 'operations_manager')
        ? next
        : next.filter((r) => !isScope(r)),
    );
  }
  const choices = STAFF_ROLES.filter((role) => !isScope(role));
  const selected = effectiveStaffPermissions(roles);
  return (
    <fieldset className="st-stack">
      <legend>{ar ? 'الأدوار الوظيفية' : 'Job roles'}</legend>
      <p>
        {ar
          ? 'اختر دورًا واحدًا أو أكثر. يتطلب التدقيق والأمن حسابين مستقلين، ولا يجمع موظف واحد بين تسجيل التسوية واعتمادها.'
          : 'Select one or more roles. Audit and security each require a separate account. Settlement and approval must stay separate.'}
      </p>
      <div className="st-grid">
        {choices.map((role) => {
          const checked = roles.includes(role);
          return (
            <label className="st-choice" key={role}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && !validStaffRoles([...roles, role])}
                onChange={() => toggle(role)}
              />
              {nameByRole[role][ar ? 0 : 1]}
            </label>
          );
        })}
      </div>
      {scoped && (
        <div className="st-stack st-inset">
          <label className="st-field">
            {ar ? 'نطاق النزاعات' : 'Dispute scope'}
            <select
              value={scope ?? ''}
              onChange={(event) => {
                const choice = event.target.value as StaffRole | '';
                const base = roles.filter((r) => !isScope(r));
                onChange(
                  choice
                    ? [...base, choice, ...roles.filter((r) => r === 'dispute_evidence')]
                    : base,
                );
              }}
            >
              <option value="">{ar ? 'دون وصول' : 'No access'}</option>
              {STAFF_ROLES.filter((r) => isScope(r) && r !== 'dispute_evidence').map((r) => (
                <option key={r} value={r}>
                  {nameByRole[r][ar ? 0 : 1]}
                </option>
              ))}
            </select>
          </label>
          {scope && (
            <label className="st-choice">
              <input
                type="checkbox"
                checked={roles.includes('dispute_evidence')}
                onChange={() => toggle('dispute_evidence')}
              />
              {nameByRole.dispute_evidence[ar ? 0 : 1]}
            </label>
          )}
        </div>
      )}
      {!!selected.length && (
        <details>
          <summary>
            {ar ? 'الصلاحيات الناتجة' : 'Resulting permissions'} ({selected.length})
          </summary>
          <AccessList grants={selected} />
        </details>
      )}
    </fieldset>
  );
}

function dateInput(iso: string | null) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function TeamDecision({
  intent,
  directory,
  refresh,
  onClose,
  onDone,
}: {
  intent: TeamIntent;
  directory: StaffDirectory;
  refresh: () => void;
  onClose: () => void;
  onDone: (member: StaffMember) => void;
}) {
  const { action, member } = intent;
  const { user } = useAuth();
  const { otpChannel } = directory;
  const invite = action === 'invite';
  const addingPhone = action === 'add_phone';
  const whatsapp = otpChannel === 'whatsapp';
  const ar = useLang().lang === 'ar';
  const [first, setFirst] = useState(member?.firstName ?? '');
  const [last, setLast] = useState(member?.lastName ?? '');
  const [address, setAddress] = useState(member?.email ?? '');
  const [mobile, setMobile] = useState(member?.phoneNumber ?? '');
  const [roles, setRoles] = useState(member?.roles ?? []);
  const [reason, setReason] = useState('');
  const currentEnd = member?.expiresAt ?? null;
  const [end, setEnd] = useState(dateInput(currentEnd));
  const [review, setReview] = useState<Decision>();
  const reviewPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (review) reviewPanel.current?.focus();
  }, [review]);
  const inFlight = useRef(false);
  const change = useMutation({
    mutationFn: saveDecision,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    onSuccess: onDone,
    onError: (error) => {
      const { code } = extractAuthError(error);
      if (code === 'STAFF_EMAIL_IN_USE' || code === 'STAFF_PHONE_IN_USE') setReview(undefined);
      if (code === 'AUTH_CHANNEL_CHANGED' || code === 'STAFF_PHONE_REQUIRED') {
        setReview(undefined);
        refresh();
      }
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const { code } = extractAuthError(change.error);
  const rejected = change.variables?.body;
  const rejectedEmail =
    code === 'STAFF_EMAIL_IN_USE' && rejected && 'email' in rejected ? rejected.email : undefined;
  const rejectedPhone = code === 'STAFF_PHONE_IN_USE' ? rejected?.phoneNumber : undefined;
  const phoneRequired = addingPhone || whatsapp || code === 'STAFF_PHONE_REQUIRED';
  const { email, phoneNumber, emailError, phoneError, emailConflict, phoneConflict } =
    checkTeamContacts(
      user,
      directory,
      {
        address,
        mobile,
        requirePhone: phoneRequired,
        rejectedEmail,
        rejectedPhone,
      },
      ar,
    );
  const staleChannel =
    review && !('userId' in review) && review.body.expectedChannel !== otpChannel;
  const channelChanged = code === 'AUTH_CHANNEL_CHANGED' || code === 'STAFF_PHONE_REQUIRED';
  const waitingForChannel =
    code === 'AUTH_CHANNEL_CHANGED' &&
    rejected &&
    'expectedChannel' in rejected &&
    rejected.expectedChannel === otpChannel;
  const staleMember =
    member &&
    (code === 'STAFF_ACCOUNT_CHANGED' ||
      directory.members.find((m) => m.id === member.id)?.version !== member.version);
  const assign = invite || action === 'roles';
  const access = assign || action === 'renew_invite' || action === 'restore';
  const changedEnd = end !== dateInput(currentEnd);
  const expiry = changedEnd ? (end ? new Date(end).toISOString() : null) : currentEnd;
  const changed =
    action !== 'roles' ||
    changedEnd ||
    member?.roles.length !== roles.length ||
    roles.some((role) => !member.roles.includes(role));
  const [invalidTime, setInvalidTime] = useState(false);
  const title = nameByAction[action][ar ? 0 : 1];
  const contactError = (invite && emailError) || ((invite || addingPhone) && phoneError);
  const eligible =
    !contactError &&
    (!invite || !!(first.trim() && last.trim())) &&
    changed &&
    (!assign || validStaffRoles(roles)) &&
    reason.trim().length >= 3 &&
    !staleMember &&
    !staleChannel &&
    !waitingForChannel;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || (review && change.isError) || !eligible) return;
    if (access && expiry && Date.parse(expiry) <= Date.now()) {
      setInvalidTime(true);
      setReview(undefined);
      return;
    }
    if (review) {
      inFlight.current = true;
      change.mutate(review);
      return;
    }
    change.reset();
    const timing = access && changedEnd ? { expiresAt: expiry } : {};
    const note = reason.trim();
    if (action === 'invite') {
      setReview({
        body: {
          firstName: first.trim(),
          lastName: last.trim(),
          email,
          expectedChannel: otpChannel,
          ...(phoneNumber && { phoneNumber }),
          reason: note,
          roles,
          ...timing,
        },
      });
    } else {
      setReview({
        userId: member.id,
        body: {
          action,
          expectedVersion: member.version,
          reason: note,
          ...(assign ? { roles } : {}),
          ...(addingPhone && { phoneNumber }),
          ...timing,
        },
      });
    }
  }
  return (
    <WorkSheet
      title={title}
      subtitle={
        review
          ? ar
            ? 'راجِع القرار قبل التأكيد'
            : 'Review before confirming'
          : (member?.email ?? (ar ? 'حساب مستقل للعمل فقط' : 'Dedicated work account'))
      }
      busy={change.isPending}
      onClose={onClose}
    >
      <form onSubmit={submit} className="st-form st-team-form">
        <div className="st-body st-stack" key={review ? 'review' : 'edit'}>
          {staleMember && (
            <div className="st-notice st-bad" role="alert">
              {ar
                ? 'تغيّر حساب الموظف. أغلق النافذة وحدّث القائمة قبل المتابعة.'
                : 'The employee record changed. Close this panel and refresh before continuing.'}
            </div>
          )}
          {(staleChannel || channelChanged) && (
            <div className="st-notice st-bad" role="alert">
              {ar
                ? 'تغيّرت طريقة الدخول. راجع بيانات الاتصال قبل التأكيد.'
                : 'The sign-in method changed. Review the contact details before confirming.'}
            </div>
          )}
          {review ? (
            <div
              className="st-stack"
              ref={reviewPanel}
              tabIndex={-1}
              role="group"
              aria-label={ar ? 'مراجعة القرار' : 'Review decision'}
            >
              <div className="st-inset">
                <h3>
                  <bdi>
                    {first} {last}
                  </bdi>
                </h3>
                <ContactSummary email={email} phoneNumber={phoneNumber} channel={otpChannel} />
              </div>
              {action === 'roles' && member && (
                <>
                  <h3>{ar ? 'قبل التغيير' : 'Current access'}</h3>
                  <StaffRoles roles={member.roles} />
                  <p>{localTime(member.expiresAt, ar)}</p>
                </>
              )}
              <h3>
                {assign
                  ? ar
                    ? 'بعد التغيير'
                    : 'Proposed access'
                  : ar
                    ? 'أدوار الحساب'
                    : 'Account roles'}
              </h3>
              <StaffRoles roles={roles} />
              {access && <p>{localTime(expiry, ar)}</p>}
              {assign && <AccessList grants={effectiveStaffPermissions(roles)} />}
              <div className="st-inset">
                <h3>{ar ? 'سبب القرار' : 'Reason'}</h3>
                <p dir="auto">{reason}</p>
              </div>
              <div className="st-notice">{decisionNotice(action, ar)}</div>
              {contactError && !staleMember && !staleChannel && (
                <div className="st-notice st-bad" role="alert">
                  {contactError}
                </div>
              )}
              {change.isError && !staleMember && <Failure error={change.error} />}
            </div>
          ) : (
            <>
              {invite ? (
                <div className="st-grid">
                  <label className="st-field">
                    {ar ? 'الاسم الأول' : 'First name'}
                    <input
                      required
                      maxLength={80}
                      value={first}
                      dir="auto"
                      onChange={(e) => setFirst(e.target.value)}
                    />
                  </label>
                  <label className="st-field">
                    {ar ? 'اسم العائلة' : 'Last name'}
                    <input
                      required
                      maxLength={80}
                      value={last}
                      dir="auto"
                      onChange={(e) => setLast(e.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <div className="st-inset">
                  <h3>
                    {member?.firstName} {member?.lastName}
                  </h3>
                  <StaffRoles roles={member?.roles ?? []} />
                </div>
              )}
              {(invite || addingPhone) && (
                <>
                  <SignInMethod channel={otpChannel} invite={invite} />
                  {invite && (
                    <ContactField
                      type="email"
                      required
                      value={address}
                      onChange={setAddress}
                      error={emailError}
                      rejected={emailConflict}
                    />
                  )}
                  <ContactField
                    type="tel"
                    required={phoneRequired}
                    value={mobile}
                    onChange={setMobile}
                    error={phoneError}
                    rejected={phoneConflict || code === 'STAFF_PHONE_REQUIRED'}
                  />
                </>
              )}
              {assign && <RolePicker roles={roles} onChange={setRoles} />}
              {access && (
                <label className="st-field">
                  {ar
                    ? 'انتهاء الوصول بالتوقيت المحلي، اختياري'
                    : 'Access end time, local and optional'}
                  <input
                    type="datetime-local"
                    value={end}
                    onChange={(e) => {
                      setEnd(e.target.value);
                      setInvalidTime(false);
                    }}
                  />
                  {invalidTime && (
                    <span className="st-notice st-bad" role="alert">
                      {ar
                        ? 'اختر موعدًا لاحقًا أو أزل التاريخ.'
                        : 'Choose a future date or clear it.'}
                    </span>
                  )}
                </label>
              )}
              <label className="st-field">
                {ar ? 'سبب القرار' : 'Reason'}
                <textarea
                  dir="auto"
                  required
                  minLength={3}
                  maxLength={240}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    ar
                      ? 'سبب مختصر دون روابط أو بيانات اتصال أو رموز تحقق'
                      : 'Brief reason without links, contact details or codes'
                  }
                />
              </label>
            </>
          )}
        </div>
        <footer className="st-line">
          <button
            className="st-btn"
            type="button"
            disabled={change.isPending}
            onClick={() => {
              if (staleMember) {
                onClose();
                refresh();
              } else if (review) {
                change.reset();
                setReview(undefined);
              } else onClose();
            }}
          >
            {staleMember
              ? ar
                ? 'إغلاق وتحديث'
                : 'Close and refresh'
              : review
                ? ar
                  ? 'تعديل'
                  : 'Edit'
                : ar
                  ? 'إلغاء'
                  : 'Cancel'}
          </button>
          <button
            className={
              'st-btn ' +
              (review && ['suspend', 'revoke_sessions'].includes(action) ? 'st-danger' : 'st-main')
            }
            disabled={!eligible || change.isPending || (!!review && change.isError)}
            type="submit"
          >
            {review ? (
              <ShieldCheck size={18} />
            ) : (
              <ArrowRight className="rtl:rotate-180" size={18} />
            )}
            {change.isPending
              ? ar
                ? 'جارٍ الحفظ…'
                : 'Saving…'
              : review
                ? ar
                  ? 'تأكيد القرار'
                  : 'Confirm decision'
                : ar
                  ? 'مراجعة القرار'
                  : 'Review decision'}
          </button>
        </footer>
      </form>
    </WorkSheet>
  );
}
