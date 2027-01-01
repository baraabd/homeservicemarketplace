import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { extractAuthError } from '../../../lib/auth-errors';
import { useAuth } from '../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { UserPlus } from 'lucide-react';
import type { TechnicalAccountSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import {
  useCreateTechnicalAccount,
  useTechnicalAccounts,
  useUpdateTechnicalAccount,
} from '../../../lib/technical/technical-api';
import {
  accountCreationIssue,
  validateTechnicalAccount,
  type CreationIssue,
} from './technical-account-form';
import { TechnicalCopyButton } from './TechnicalCopyButton';
import './technical-monitor.css';

function TeamSignInLink() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const url = new URL('/technical/login', window.location.origin);

  return (
    <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900">
      <p className="tm-muted">
        {ar
          ? 'شارك هذا الرابط مع التقنيين للدخول برمز تحقق يصل إلى بريدهم الإلكتروني.'
          : 'Share this link with technicians. They sign in with a verification code sent by email.'}
      </p>
      <div className="tm-row tm-between">
        <Link to={url.pathname} className="tm-directory-link min-w-0 max-w-full">
          <bdi dir="ltr" className="select-all break-all">
            {url.href}
          </bdi>
        </Link>
        <TechnicalCopyButton
          value={url.href}
          label={ar ? 'نسخ رابط الدخول' : 'Copy sign-in link'}
          copiedLabel={ar ? 'تم نسخ الرابط.' : 'Link copied.'}
          manualLabel={
            ar
              ? 'تعذر النسخ تلقائيًا. حدّد الرابط وانسخه يدويًا.'
              : 'Select the link and copy it manually.'
          }
        />
      </div>
    </div>
  );
}

/** Gate both entry points before any account data or mutation hooks mount. */
export function TechnicalAccounts({ embedded = false }: { embedded?: boolean }) {
  const { user } = useAuth();
  const { lang } = useLang();
  if (!isPrimaryAdmin(user)) {
    if (embedded) return null;
    return (
      <p role="alert" className="tm-error">
        {lang === 'ar'
          ? 'إدارة حسابات الفريق التقني متاحة للمسؤول الرئيسي فقط.'
          : 'Only the primary administrator can manage technical team accounts.'}
      </p>
    );
  }
  return <TechnicalTeamSettings />;
}

function TechnicalTeamSettings() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const accounts = useTechnicalAccounts(true);
  const create = useCreateTechnicalAccount();
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [issue, setIssue] = useState<CreationIssue | null>(null);

  function fieldProps(name: string) {
    return {
      name,
      'aria-invalid': issue?.field === name,
      'aria-describedby': issue?.field === name ? 'technical-account-error' : undefined,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const input = {
      email: String(values.get('email') ?? '')
        .trim()
        .toLowerCase(),
      firstName: String(values.get('firstName') ?? '').trim(),
      lastName: String(values.get('lastName') ?? '').trim(),
    };
    function report(problem: CreationIssue) {
      setIssue(problem);
      const field = problem.field && form.elements.namedItem(problem.field);
      if (field instanceof HTMLInputElement) field.focus();
    }
    const invalid = validateTechnicalAccount(input, ar);
    if (invalid) return report(invalid);
    setIssue(null);
    try {
      await create.mutateAsync(input);
      form.reset();
      setFormOpen(false);
      setNotice(
        ar
          ? 'أُنشئ الحساب التقني. يمكنه الدخول من بوابة الفريق التقني.'
          : 'Technical account created. It can sign in through the team portal.',
      );
    } catch (error) {
      report(accountCreationIssue(error, ar));
    } finally {
      create.reset();
    }
  }

  if (extractAuthError(accounts.error).status === 403)
    return (
      <p role="alert" className="tm-error">
        {ar ? 'ليس لديك صلاحية إدارة الحسابات التقنية.' : 'You cannot manage technical accounts.'}
      </p>
    );

  return (
    <section className="tm-panel tm-card tm-stack" aria-labelledby="technical-accounts-title">
      <div className="tm-row tm-between">
        <div>
          <h2 id="technical-accounts-title" className="font-bold">
            {ar ? 'حسابات الفريق التقني' : 'Technical team accounts'}
          </h2>
          <p className="tm-muted">
            {ar
              ? 'أنشئ حسابًا مستقلًا لمراقبة الأعطال ببريد مخصص.'
              : 'Create a dedicated incident account with a dedicated email address.'}
          </p>
          <Link className="tm-directory-link" to="/admin/users?role=admin">
            {ar
              ? 'إدارة الدور التقني للمسؤولين الحاليين'
              : 'Manage technical access for existing administrators'}
          </Link>
        </div>
        <button
          className="tm-button"
          type="button"
          aria-expanded={formOpen}
          disabled={create.isPending}
          onClick={() => {
            setIssue(null);
            setNotice('');
            setFormOpen(!formOpen);
          }}
        >
          <UserPlus size={17} aria-hidden="true" />
          {ar ? 'إضافة عضو' : 'Add team member'}
        </button>
      </div>
      <TeamSignInLink />
      {notice && (
        <p role="status" className="tm-success">
          {notice}
        </p>
      )}
      {formOpen && (
        <form
          className="tm-stack"
          aria-busy={create.isPending}
          onSubmit={(event) => void submit(event)}
        >
          {issue && (
            <p id="technical-account-error" role="alert" className="tm-error">
              {issue.message}
            </p>
          )}
          <fieldset className="tm-detail-grid min-w-0" disabled={create.isPending}>
            <label className="tm-field">
              {ar ? 'الاسم الأول' : 'First name'}
              <input
                className="tm-input"
                {...fieldProps('firstName')}
                autoComplete="given-name"
                maxLength={80}
                required
              />
            </label>
            <label className="tm-field">
              {ar ? 'اسم العائلة' : 'Last name'}
              <input
                className="tm-input"
                {...fieldProps('lastName')}
                autoComplete="family-name"
                maxLength={80}
                required
              />
            </label>
            <label className="tm-field">
              {ar ? 'البريد الإلكتروني' : 'Email'}
              <input
                className="tm-input"
                {...fieldProps('email')}
                type="email"
                autoComplete="off"
                dir="ltr"
                maxLength={254}
                required
              />
            </label>
          </fieldset>
          <div className="tm-row">
            <button className="tm-button tm-button-primary" disabled={create.isPending}>
              {create.isPending
                ? ar
                  ? 'جارٍ الإنشاء…'
                  : 'Creating…'
                : ar
                  ? 'إنشاء حساب تقني'
                  : 'Create technical account'}
            </button>
          </div>
        </form>
      )}
      {accounts.isError && (
        <p className="tm-error" role="alert">
          {ar ? 'تعذر تحميل حسابات الفريق.' : 'Could not load team accounts.'}{' '}
          <button type="button" className="tm-button" onClick={() => void accounts.refetch()}>
            {ar ? 'أعد المحاولة' : 'Retry'}
          </button>
        </p>
      )}
      {accounts.isLoading && (
        <p role="status" className="tm-muted">
          {ar ? 'جارٍ تحميل الفريق…' : 'Loading team…'}
        </p>
      )}
      {accounts.data?.length === 0 && (
        <p className="tm-muted">
          {ar ? 'لم يُضف أي حساب تقني بعد.' : 'No technical accounts yet.'}
        </p>
      )}
      {accounts.data?.map((account) => (
        <AccountRow key={account.id} account={account} />
      ))}
    </section>
  );
}

function AccountRow({ account }: { account: TechnicalAccountSummary }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const mutation = useUpdateTechnicalAccount();
  const [message, setMessage] = useState('');

  async function update(body: { active: boolean }) {
    setMessage('');
    try {
      await mutation.mutateAsync({ id: account.id, body });
      setMessage(
        ar
          ? 'حُدّث الحساب. تُلغى الجلسات القديمة عند إيقاف الحساب.'
          : 'Account updated. Deactivation revokes existing sessions.',
      );
    } catch {
      setMessage(ar ? 'تعذر تحديث الحساب. أعد المحاولة.' : 'Account update failed. Please retry.');
    } finally {
      mutation.reset();
    }
  }

  return (
    <div className="tm-card tm-stack">
      <div className="tm-row tm-between">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-bold" dir="auto">
            {account.displayName}
          </p>
          <p className="tm-muted" dir="ltr">
            {account.email}
          </p>
          <span className="tm-badge">
            {account.active ? (ar ? 'نشط' : 'Active') : ar ? 'موقوف' : 'Inactive'}
          </span>
        </div>
        <div className="tm-row">
          <button
            className="tm-button"
            type="button"
            disabled={mutation.isPending}
            onClick={() => void update({ active: !account.active })}
          >
            {account.active
              ? ar
                ? 'إيقاف الحساب'
                : 'Deactivate'
              : ar
                ? 'تفعيل الحساب'
                : 'Activate'}
          </button>
        </div>
      </div>
      {message && (
        <p role="status" className="tm-muted">
          {message}
        </p>
      )}
    </div>
  );
}
