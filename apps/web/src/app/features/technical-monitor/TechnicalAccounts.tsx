import { useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { KeyRound, UserPlus } from 'lucide-react';
import type { TechnicalAccountSummary } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import {
  useCreateTechnicalAccount,
  useTechnicalAccounts,
  useUpdateTechnicalAccount,
} from '../../../lib/technical/technical-api';
import './technical-monitor.css';

/** Administrator settings and dual-role monitor only. The API independently enforces this role. */
export function TechnicalAccounts() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const accounts = useTechnicalAccounts(true);
  const create = useCreateTechnicalAccount();
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setNotice('');
    try {
      await create.mutateAsync({
        email: String(values.get('email') ?? '').trim(),
        password: String(values.get('password') ?? ''),
        firstName: String(values.get('firstName') ?? '').trim(),
        lastName: String(values.get('lastName') ?? '').trim(),
      });
      form.reset();
      setFormOpen(false);
      setNotice(
        ar
          ? 'أُنشئ الحساب التقني. يمكنه الدخول من بوابة الفريق التقني.'
          : 'Technical account created. It can sign in through the team portal.',
      );
      // Mutation variables can include the password. Do not retain it in the local mutation result.
      create.reset();
    } catch (error) {
      setNotice(
        isAxiosError(error) && error.response?.status === 409
          ? ar
            ? 'هذا البريد مرتبط بحساب موجود. استخدم بريدًا مخصصًا للفريق التقني.'
            : 'This email belongs to an existing account. Use a dedicated team email.'
          : ar
            ? 'تعذر إنشاء الحساب. تحقق من الحقول وحاول مجددًا.'
            : 'Account creation failed. Check the fields and try again.',
      );
      create.reset();
    }
  }

  return (
    <section className="tm-card tm-stack" aria-labelledby="technical-accounts-title">
      <div className="tm-row tm-between">
        <div>
          <h2 id="technical-accounts-title" className="font-bold">
            {ar ? 'حسابات الفريق التقني' : 'Technical team accounts'}
          </h2>
          <p className="tm-muted">
            {ar
              ? 'حسابات مخصصة لمراقبة الأعطال. ينشئها مدير المنصة ويوقفها عند الحاجة.'
              : 'Dedicated incident access. Platform administrators create and deactivate these accounts.'}
          </p>
        </div>
        <button
          className="tm-button"
          type="button"
          aria-expanded={formOpen}
          onClick={() => setFormOpen(!formOpen)}
        >
          <UserPlus size={17} aria-hidden="true" />
          {ar ? 'إضافة عضو' : 'Add team member'}
        </button>
      </div>
      {notice && (
        <p role="status" className="tm-muted">
          {notice}
        </p>
      )}
      {formOpen && (
        <form className="tm-stack" onSubmit={(event) => void submit(event)}>
          <div className="tm-detail-grid">
            <label className="tm-field">
              {ar ? 'الاسم الأول' : 'First name'}
              <input
                className="tm-input"
                name="firstName"
                autoComplete="given-name"
                maxLength={80}
                required
              />
            </label>
            <label className="tm-field">
              {ar ? 'اسم العائلة' : 'Last name'}
              <input
                className="tm-input"
                name="lastName"
                autoComplete="family-name"
                maxLength={80}
                required
              />
            </label>
            <label className="tm-field">
              {ar ? 'البريد الإلكتروني' : 'Email'}
              <input
                className="tm-input"
                name="email"
                type="email"
                autoComplete="off"
                dir="ltr"
                maxLength={254}
                required
              />
            </label>
            <label className="tm-field">
              {ar
                ? 'كلمة مرور جديدة (12 حرفًا على الأقل)'
                : 'New password (at least 12 characters)'}
              <input
                className="tm-input"
                name="password"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                minLength={12}
                maxLength={128}
                required
              />
            </label>
          </div>
          <p className="tm-muted">
            {ar
              ? 'شارك بيانات الدخول مباشرة مع صاحب الحساب عبر وسيلة آمنة. لا تضف كلمة المرور إلى التذاكر.'
              : 'Share credentials directly with the account holder through a secure channel. Keep passwords out of tickets.'}
          </p>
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
  const [resetOpen, setResetOpen] = useState(false);
  const [message, setMessage] = useState('');

  async function update(body: { active?: boolean; password?: string }) {
    setMessage('');
    try {
      await mutation.mutateAsync({ id: account.id, body });
      setResetOpen(false);
      setMessage(
        ar
          ? 'حُدّث الحساب. تُلغى الجلسات القديمة عند تغيير كلمة المرور أو إيقاف الحساب.'
          : 'Account updated. Password changes and deactivation revoke existing sessions.',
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
        <div>
          <p className="font-bold">{account.displayName}</p>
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
          <button
            className="tm-button"
            type="button"
            aria-expanded={resetOpen}
            onClick={() => setResetOpen(!resetOpen)}
          >
            <KeyRound size={16} aria-hidden="true" />
            {ar ? 'تغيير كلمة المرور' : 'Change password'}
          </button>
        </div>
      </div>
      {message && (
        <p role="status" className="tm-muted">
          {message}
        </p>
      )}
      {resetOpen && (
        <form
          className="tm-row"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const password = String(new FormData(form).get('password') ?? '');
            form.reset();
            void update({ password });
          }}
        >
          <label className="tm-field grow">
            {ar ? 'كلمة المرور الجديدة' : 'New password'}
            <input
              className="tm-input"
              type="password"
              name="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
          <button className="tm-button tm-button-primary" disabled={mutation.isPending}>
            {ar ? 'حفظ كلمة المرور' : 'Save password'}
          </button>
        </form>
      )}
    </div>
  );
}
