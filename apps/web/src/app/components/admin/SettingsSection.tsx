import { setupLink } from '../../features/passkeys/passkey-route';
import { useMemo, useState } from 'react';
import { Save, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import {
  isAuthLoginMode,
  type AdminSettingFieldSchema,
  type AdminSettingsValues,
} from '@homeservicemarketplace/contracts';

import { useAdminSettings, useUpdateAdminSettings } from '../../hooks/admin/useAdminSettings';
import { useAuth } from '../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { extractAuthError } from '../../../lib/auth-errors';
import { AuthChannelSetting } from './AuthChannelSetting';
import { SplashDurationSetting } from './SplashDurationSetting';
import '../../features/admin-verification/components/admin-identity-cases.css';
import { IdentityScanSettings } from '../../features/admin-verification/scanner/IdentityScanSettings';

// Sprint 6.5 — extracted, real, API-driven Settings section.
// Replaces the prior PricingSettingsSection that used setTimeout(500)
// to fake persistence. Layout:
//
//   • Loads /v1/admin/settings on mount (whitelisted bulk).
//   • Renders one editor per schema field (integer / string / email
//     / currency / boolean).
//   • PATCHes /v1/admin/settings with only the changed fields.
//   • Client-side validation mirrors the server-side rules so the
//     operator sees errors before they hit the network.
//   • Loading / saving / error / success states are all explicit.

export function SettingsSection({ lang }: { lang: string }) {
  const isAr = lang === 'ar';
  const { user } = useAuth();
  // The API omits this flag on installations without a designated administrator.
  const channelReadOnly = user?.isPrimaryAdmin === false;
  const settingsQuery = useAdminSettings();
  const save = useUpdateAdminSettings();

  const data = settingsQuery.data;
  const splash = data?.schema.find(
    (field) => field.key === 'app.splashDurationSeconds' && field.inEffect !== false,
  );
  const [changes, setChanges] = useState<AdminSettingsValues>({});
  const draft = useMemo(() => ({ ...data?.values, ...changes }), [data?.values, changes]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  // Keep unsaved edits across background refreshes; the server owns saved values.
  const dirtyKeys = useMemo(() => {
    if (!data) return [] as string[];
    const keys: string[] = [];
    for (const field of data.schema) {
      // R17-D: a setting the platform does not read is never part of a save.
      if (field.inEffect === false) continue;
      if (field.key === 'auth.otpChannel' && channelReadOnly) continue;
      if (!shallowEqual(draft[field.key], data.values[field.key])) {
        keys.push(field.key);
      }
    }
    return keys;
  }, [draft, data, channelReadOnly]);

  const isDirty = dirtyKeys.length > 0;

  const L = {
    title: isAr ? 'الإعدادات' : 'Settings',
    save: isAr ? 'حفظ التغييرات' : 'Save changes',
    saving: isAr ? 'جارٍ الحفظ…' : 'Saving…',
    saved: isAr ? 'تم الحفظ' : 'Saved',
    revert: isAr ? 'إلغاء' : 'Discard',
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    failed: isAr ? 'تعذّر تحميل الإعدادات.' : 'Could not load settings.',
    saveFailed: isAr ? 'فشل الحفظ.' : 'Save failed.',
    lastUpdated: isAr ? 'آخر تحديث:' : 'Last updated:',
    never: isAr ? 'لم يُعدَّل بعد' : 'never',
    fixErrors: isAr ? 'يرجى تصحيح الأخطاء قبل الحفظ.' : 'Please fix the errors before saving.',
    refused: isAr
      ? 'رفض الخادم هذه القيمة. لم يُحفظ شيء.'
      : 'The server refused this value. Nothing was saved.',
    forbidden: isAr
      ? 'لم تعد صلاحياتك تسمح بهذا الإجراء. لم يُحفظ شيء.'
      : 'Your permissions no longer allow this. Nothing was saved.',
    signedOut: isAr
      ? 'انتهت جلستك. سجّل الدخول مجدداً؛ لم يُحفظ شيء.'
      : 'Your session has ended. Sign in again; nothing was saved.',
    notInEffect: isAr
      ? 'لا تقرأ المنصة هذا الإعداد حالياً، لذا لا يمكن تعديله.'
      : 'The platform does not read this setting, so it cannot be changed.',
  };

  const onSave = async () => {
    if (!data || !isDirty) return;
    // Client-side validation pass; mirrors the server-side rules.
    const fieldErrors: Record<string, string> = {};
    const payload: AdminSettingsValues = {};
    for (const key of dirtyKeys) {
      const field = data.schema.find((f) => f.key === key)!;
      const next = draft[key];
      const err = validateClient(field, next);
      if (err) {
        fieldErrors[key] = err;
      } else {
        payload[key] = next;
      }
    }
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      setServerError(null);
      return;
    }
    setServerError(null);
    try {
      await save.mutateAsync({ values: payload });
      setChanges({});
    } catch (err: unknown) {
      // Fixed copy by outcome; the backend's raw message is never shown.
      const { status } = extractAuthError(err);
      setServerError(
        status === 400
          ? L.refused
          : status === 401
            ? L.signedOut
            : status === 403
              ? L.forbidden
              : L.saveFailed,
      );
    }
  };

  const onRevert = () => {
    if (!data) return;
    setChanges({});
    setErrors({});
    setServerError(null);
  };

  return (
    <div className="admin-review ar-stack">
      <IdentityScanSettings lang={lang} />
      {isPrimaryAdmin(user) && (
        <Link to={setupLink} className="ar-card ar-settings-link">
          <ShieldCheck size={24} aria-hidden />
          <div className="ar-stack">
            <h2 className="ar-heading">
              {isAr ? 'مفاتيح مرور المسؤول الرئيسي' : 'Administrator passkeys'}
            </h2>
            <p className="ar-muted">
              {isAr
                ? 'سجّل مفتاح مرور لتأكيد القرارات الحساسة وأضف مفتاحًا احتياطيًا.'
                : 'Register a passkey for sensitive decisions and add a backup key.'}
            </p>
          </div>
        </Link>
      )}
      {isPrimaryAdmin(user) && (
        <Link to="/admin/settings/technical-team" className="ar-card ar-settings-link">
          <ShieldCheck size={24} aria-hidden />
          <div className="ar-stack">
            <h2 className="ar-heading">
              {isAr ? 'حسابات الفريق التقني' : 'Technical team accounts'}
            </h2>
            <p className="ar-muted">
              {isAr
                ? 'إدارة حسابات الفريق التقني وصلاحية دخولها. تفاصيل الأعطال متاحة للدور التقني فقط.'
                : 'Manage technical team accounts and access. Incident details require the technical role.'}
            </p>
          </div>
        </Link>
      )}
      <Link to="/admin/settings/verification-policies" className="ar-card ar-settings-link">
        <ShieldCheck size={24} aria-hidden />
        <div className="ar-stack">
          <h2 className="ar-heading">{isAr ? 'سياسات التوثيق' : 'Verification policies'}</h2>
          <p className="ar-muted">
            {isAr
              ? 'إدارة الوثائق المطلوبة حسب البلد ونوع المهني والتخصص. تتطلب صلاحية إدارة السياسات.'
              : 'Manage required documents by country, provider type and specialty. Policy management permission is required.'}
          </p>
        </div>
      </Link>
      {/* Wraps on narrow screens: the localized timestamp varies in length. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2
          className="text-slate-900 dark:text-white"
          style={{ fontSize: '22px', fontWeight: 800 }}
        >
          {L.title}
        </h2>
        <p
          className="text-slate-500 dark:text-slate-400 min-w-0"
          style={{ fontSize: '11px', overflowWrap: 'anywhere' }}
        >
          {L.lastUpdated}{' '}
          <strong>
            {data?.lastUpdatedAt
              ? new Date(data.lastUpdatedAt).toLocaleString(isAr ? 'ar' : 'en')
              : L.never}
          </strong>
        </p>
      </div>

      {settingsQuery.isPending ? (
        <p
          className="text-slate-500 dark:text-slate-400 py-12 text-center"
          role="status"
          style={{ fontSize: '13px' }}
        >
          {L.loading}
        </p>
      ) : settingsQuery.isError ? (
        <p
          className="text-rose-600 px-4 py-2 rounded-2xl bg-rose-50 dark:bg-rose-900/30"
          role="status"
          style={{ fontSize: '13px' }}
        >
          {L.failed}
        </p>
      ) : data ? (
        <div className="ar-settings-form bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-5 flex flex-col gap-4">
          {splash && (
            <SplashDurationSetting
              field={splash}
              value={draft[splash.key]}
              savedValue={data.values[splash.key]}
              lang={lang}
              disabled={save.isPending}
              onChange={(seconds) => {
                setChanges((d) => ({ ...d, [splash.key]: seconds }));
                setServerError(null);
              }}
            />
          )}
          {data.schema
            .filter((field) => field.key === 'auth.otpChannel')
            .map((field) => (
              <AuthChannelSetting
                key={field.key}
                value={channelReadOnly ? data.values[field.key] : draft[field.key]}
                savedValue={data.values[field.key]}
                readOnly={channelReadOnly}
                lang={lang}
                disabled={save.isPending}
                onChange={(v) => {
                  setChanges((d) => ({ ...d, [field.key]: v }));
                  setServerError(null);
                }}
              />
            ))}
          {data.schema.some((field) => field.key === 'default_currency') && (
            <div data-testid="setting-readonly-default_currency">
              <p className="text-sm font-bold">{isAr ? 'عملة التسعير' : 'Pricing currency'}</p>
              <p className="ar-muted">
                {isAr
                  ? 'أسعار الباقات السنوية وعروض الخدمات في سوريا بالليرة السورية (SYP).'
                  : 'Annual plans and service quotes in Syria are priced in Syrian pounds (SYP).'}
              </p>
            </div>
          )}
          {data.schema
            .filter(
              (field) =>
                field !== splash &&
                field.key !== 'auth.otpChannel' &&
                field.key !== 'default_currency',
            )
            .map((field) => (
              <FieldEditor
                key={field.key}
                field={field}
                value={draft[field.key]}
                defaultValue={data.defaults[field.key]}
                error={errors[field.key]}
                readOnlyNote={field.inEffect === false ? L.notInEffect : null}
                onChange={(v) => setChanges((d) => ({ ...d, [field.key]: v }))}
              />
            ))}

          <div
            className="ar-settings-actions flex flex-wrap items-center gap-3 py-2 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800"
            data-active={isDirty || save.isPending || save.isSuccess}
          >
            <button
              type="button"
              onClick={onSave}
              disabled={!isDirty || save.isPending}
              className="min-h-11 px-4 py-2 rounded-2xl bg-blue-600 text-white disabled:opacity-50 flex items-center gap-1.5"
              style={{ fontSize: '12px', fontWeight: 700 }}
            >
              <Save size={13} />
              {save.isPending ? L.saving : L.save}
            </button>
            <button
              type="button"
              onClick={onRevert}
              disabled={!isDirty || save.isPending}
              className="min-h-11 px-4 py-2 rounded-2xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50"
              style={{ fontSize: '12px', fontWeight: 700 }}
            >
              {L.revert}
            </button>
            {save.isSuccess && !isDirty ? (
              <span className="text-green-600" role="status" style={{ fontSize: '11px' }}>
                ✓ {L.saved}
              </span>
            ) : null}
            {Object.keys(errors).length > 0 ? (
              <span className="text-rose-600" role="status" style={{ fontSize: '11px' }}>
                {L.fixErrors}
              </span>
            ) : null}
            {serverError ? (
              <span className="text-rose-600" role="alert" style={{ fontSize: '11px' }}>
                {serverError}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function validateClient(field: AdminSettingFieldSchema, value: unknown): string | null {
  if (field.key === 'auth.otpChannel' && !isAuthLoginMode(value)) return 'Choose a sign-in method.';
  switch (field.type) {
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return 'Must be an integer.';
      if (field.min !== undefined && value < field.min) return `Must be ≥ ${field.min}.`;
      if (field.max !== undefined && value > field.max) return `Must be ≤ ${field.max}.`;
      return null;
    case 'string':
      if (typeof value !== 'string' || value.trim().length === 0) return 'Must not be empty.';
      return null;
    case 'boolean':
      if (typeof value !== 'boolean') return 'Must be true or false.';
      return null;
    case 'email': {
      // Linear and bounded (no backtracking pattern); the server decides.
      const v = typeof value === 'string' ? value.trim() : '';
      const at = v.indexOf('@');
      if (
        v.length === 0 ||
        v.length > 254 ||
        /\s/.test(v) ||
        at <= 0 ||
        at !== v.lastIndexOf('@') ||
        !v.slice(at + 1).includes('.')
      )
        return 'Must be a valid email address.';
      return null;
    }
    case 'currency':
      if (value !== 'SYP') return 'Use Syrian pounds (SYP).';
      return null;
    default:
      return null;
  }
}

function FieldEditor({
  field,
  value,
  defaultValue,
  error,
  readOnlyNote,
  onChange,
}: {
  field: AdminSettingFieldSchema;
  value: unknown;
  defaultValue: unknown;
  error: string | undefined;
  readOnlyNote: string | null;
  onChange: (v: unknown) => void;
}) {
  const id = `setting-${field.key}`;
  // R17-D: a setting no product code reads is shown, never edited.
  if (readOnlyNote)
    return (
      <div className="flex flex-col gap-1.5" data-testid={`setting-readonly-${field.key}`}>
        <p
          className="text-slate-700 dark:text-slate-200"
          style={{ fontSize: '13px', fontWeight: 700, overflowWrap: 'anywhere' }}
        >
          {field.key}
        </p>
        <p className="text-slate-500" style={{ fontSize: '11px' }}>
          {field.description}
        </p>
        <p className="text-slate-600 dark:text-slate-300" style={{ fontSize: '12px' }}>
          <code dir="ltr" style={{ overflowWrap: 'anywhere' }}>
            {String(value ?? defaultValue)}
          </code>{' '}
          — {readOnlyNote}
        </p>
      </div>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-slate-700 dark:text-slate-200"
        style={{ fontSize: '13px', fontWeight: 700, overflowWrap: 'anywhere' }}
      >
        {field.key}
      </label>
      <p className="text-slate-500" style={{ fontSize: '11px' }}>
        {field.description}{' '}
        <span className="text-slate-500 dark:text-slate-400">
          (default: <code>{String(defaultValue)}</code>)
        </span>
      </p>
      {field.type === 'integer' ? (
        <input
          id={id}
          type="number"
          value={typeof value === 'number' ? value : ''}
          min={field.min}
          max={field.max}
          step={1}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') return onChange('' as unknown as number);
            const parsed = Number.parseInt(raw, 10);
            onChange(Number.isNaN(parsed) ? raw : parsed);
          }}
          className="px-3 py-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          style={{ fontSize: '13px' }}
        />
      ) : field.type === 'boolean' ? (
        <label className="flex items-center gap-2" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="text-slate-600 dark:text-slate-300" style={{ fontSize: '12px' }}>
            {value ? 'enabled' : 'disabled'}
          </span>
        </label>
      ) : (
        <input
          id={id}
          type={field.type === 'email' ? 'email' : 'text'}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => {
            // Normalise currency codes to uppercase as they're typed.
            const raw = e.target.value;
            onChange(field.type === 'currency' ? raw.toUpperCase() : raw);
          }}
          className="px-3 py-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          style={{ fontSize: '13px' }}
        />
      )}
      {error ? (
        <p className="text-rose-600" role="alert" style={{ fontSize: '11px' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
