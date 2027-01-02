import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  MAX_ANNUAL_PRICE_SYP,
  type AnnualPlan,
  type ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { saveGateway, savePaymentMethod, savePlan } from './annual-plans.api';
import { describeError, directoryLabels, planName } from './display';
import { hasAnnualPrice } from './pricing';
import { PlanCard } from './PlanCard';
import { GatewayFields } from './GatewayFields';
import { walletCode } from './shamcash-wallet';
import { isCountryMethod, methodName, validDestination } from './payment-settings';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';

function NumberField({
  label,
  value,
  onChange,
  min = 1,
  max = 100,
  step = 1,
  disabled = false,
}: {
  label: string;
  value: number | null;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        dir="ltr"
        min={min}
        max={max}
        step={step}
        required
        value={value !== null && Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        disabled={disabled}
      />
    </label>
  );
}

function PlanFields({
  plan,
  patch,
}: {
  plan: AnnualPlan;
  patch: (changes: Partial<AnnualPlan>) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const basic = plan.code === 'basic';
  const ai = plan.specialtyApprovalMode === 'ai_auto';
  const directory = directoryLabels(lang);
  return (
    <div className="ap-split">
      <div className="ap-stack">
        <fieldset className="ap-grid">
          <legend>{ar ? 'الاسم والتسعير' : 'Name and pricing'}</legend>
          <label>
            {ar ? 'الاسم بالعربية' : 'Arabic name'}
            <input
              dir="rtl"
              required
              maxLength={64}
              value={plan.nameAr}
              onChange={(e) => patch({ nameAr: e.target.value })}
            />
          </label>
          <label>
            {ar ? 'الاسم بالإنجليزية' : 'English name'}
            <input
              dir="ltr"
              required
              maxLength={64}
              value={plan.nameEn}
              onChange={(e) => patch({ nameEn: e.target.value })}
            />
          </label>
          <NumberField
            label={ar ? 'السعر السنوي بالليرة السورية' : 'Annual price in SYP'}
            value={plan.annualPriceSyp}
            min={basic ? 0 : 1}
            max={MAX_ANNUAL_PRICE_SYP}
            onChange={(annualPriceSyp) => patch({ annualPriceSyp })}
            disabled={basic}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.isActive}
              disabled={basic}
              onChange={(e) => patch({ isActive: e.target.checked })}
            />
            {ar ? 'متاحة للاشتراك' : 'Open for subscription'}
          </label>
        </fieldset>
        <fieldset className="ap-grid">
          <legend>{ar ? 'التخصصات والمراجعة' : 'Specialties and review'}</legend>
          <NumberField
            label={ar ? 'الحد الأقصى للتخصصات' : 'Specialty limit'}
            value={plan.maxSpecialties}
            disabled={plan.maxSpecialties === null}
            onChange={(maxSpecialties) => patch({ maxSpecialties })}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.maxSpecialties === null}
              onChange={(e) => patch({ maxSpecialties: e.target.checked ? null : 1 })}
            />
            {ar ? 'تخصصات مرتبطة بلا حد' : 'Unlimited related specialties'}
          </label>
          <label>
            {ar ? 'طريقة الموافقة' : 'Approval mode'}
            <select
              value={plan.specialtyApprovalMode}
              onChange={(e) =>
                patch({
                  specialtyApprovalMode:
                    e.target.value === 'ai_auto' ? 'ai_auto' : 'admin_low_priority',
                })
              }
            >
              <option value="admin_low_priority">
                {ar ? 'مراجعة يدوية بأولوية منخفضة' : 'Low-priority admin review'}
              </option>
              <option value="ai_auto">
                {ar ? 'موافقة تلقائية بالذكاء الاصطناعي' : 'Automatic AI approval'}
              </option>
            </select>
          </label>
          {ai && (
            <NumberField
              label={ar ? 'الحد الأدنى للثقة (0–1)' : 'Minimum confidence (0–1)'}
              value={plan.aiConfidenceThreshold}
              disabled={!ai}
              min={0}
              max={1}
              step={0.01}
              onChange={(aiConfidenceThreshold) => patch({ aiConfidenceThreshold })}
            />
          )}
        </fieldset>
        <fieldset className="ap-grid">
          <legend>{ar ? 'الخريطة وتنفيذ الأعمال' : 'Map and job capacity'}</legend>
          <NumberField
            label={ar ? 'نطاق العمل بالكيلومتر' : 'Radius in km'}
            value={plan.maxRadiusKm}
            max={500}
            disabled={plan.maxRadiusKm === null}
            onChange={(maxRadiusKm) => patch({ maxRadiusKm })}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.maxRadiusKm === null}
              onChange={(e) => patch({ maxRadiusKm: e.target.checked ? null : 1 })}
            />
            {ar ? 'كامل المدينة' : 'Citywide'}
          </label>
          <NumberField
            label={ar ? 'تأخير الظهور بالدقائق' : 'Map delay in minutes'}
            value={plan.mapDelayMinutes}
            min={0}
            max={1440}
            onChange={(mapDelayMinutes) => patch({ mapDelayMinutes })}
          />
          <NumberField
            label={ar ? 'الأعمال المتزامنة' : 'Concurrent jobs'}
            value={plan.maxConcurrentActiveJobs}
            onChange={(maxConcurrentActiveJobs) => patch({ maxConcurrentActiveJobs })}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.allowScheduledQueueWhenBusy}
              onChange={(e) =>
                patch({
                  allowScheduledQueueWhenBusy: e.target.checked,
                  maxScheduledJobs: e.target.checked ? plan.maxScheduledJobs || 1 : 0,
                })
              }
            />
            {ar ? 'السماح بالانتظار عند الانشغال' : 'Allow queue when busy'}
          </label>
          <NumberField
            label={ar ? 'حد الأعمال المنتظرة' : 'Queue limit'}
            value={plan.maxScheduledJobs}
            disabled={!plan.allowScheduledQueueWhenBusy}
            onChange={(maxScheduledJobs) => patch({ maxScheduledJobs })}
          />
          <NumberField
            label={ar ? 'الإغلاق التلقائي بعد (ساعة)' : 'Auto-close after (hours)'}
            value={plan.autoCloseHours}
            max={720}
            onChange={(autoCloseHours) => patch({ autoCloseHours })}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.priorityAlerts}
              onChange={(e) => patch({ priorityAlerts: e.target.checked })}
            />
            {ar ? 'تنبيهات عاجلة' : 'Priority alerts'}
          </label>
        </fieldset>
        <fieldset className="ap-grid">
          <legend>{ar ? 'الظهور في الدليل والعروض' : 'Directory and bids'}</legend>
          <label>
            {ar ? 'فئة الدليل' : 'Directory tier'}
            <select
              value={plan.directoryTier}
              onChange={(e) => {
                const directoryTier = e.target.value as AnnualPlan['directoryTier'];
                patch({
                  directoryTier,
                  ...(directoryTier === 'none'
                    ? { directBookingEnabled: false, qrCardEnabled: false }
                    : {}),
                });
              }}
            >
              {Object.entries(directory).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <NumberField
            label={ar ? 'عدد صور معرض الأعمال' : 'Portfolio image limit'}
            value={plan.maxPortfolioItems}
            onChange={(maxPortfolioItems) => patch({ maxPortfolioItems })}
          />
          <label className="ap-check">
            <input
              type="checkbox"
              disabled={plan.directoryTier === 'none'}
              checked={plan.directBookingEnabled}
              onChange={(e) => patch({ directBookingEnabled: e.target.checked })}
            />
            {ar ? 'الحجز المباشر' : 'Direct booking'}
          </label>
          <label className="ap-check">
            <input
              type="checkbox"
              checked={plan.priorityBidPlacement}
              onChange={(e) => patch({ priorityBidPlacement: e.target.checked })}
            />
            {ar ? 'أولوية ترتيب العروض' : 'Priority bid placement'}
          </label>
          <label className="ap-check">
            <input
              type="checkbox"
              disabled={plan.directoryTier === 'none'}
              checked={plan.qrCardEnabled}
              onChange={(e) => patch({ qrCardEnabled: e.target.checked })}
            />
            {ar ? 'بطاقة QR للملف' : 'Profile QR card'}
          </label>
        </fieldset>
      </div>
      <aside className="ap-preview ap-stack">
        <h4>{ar ? 'معاينة بطاقة المهني' : 'Provider preview'}</h4>
        {!plan.isActive && (
          <p className="ap-hint">
            {ar ? 'مخفية عن المشتركين الجدد.' : 'Hidden from new subscribers.'}
          </p>
        )}
        <PlanCard plan={plan} />
      </aside>
    </div>
  );
}

export function PlanEditor({
  initial,
  onCancel,
  onSaved,
}: {
  initial: AnnualPlan | ShamCashConfig;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [draft, setDraft] = useState(initial);
  const [reason, setReason] = useState('');
  const [qrValid, setQrValid] = useState(false);
  const [walletConfirmed, setWalletConfirmed] = useState(false);
  const walletChanged =
    !('code' in initial) &&
    !('code' in draft) &&
    !isCountryMethod(draft) &&
    walletCode.test(draft.recipientLabel) &&
    (draft.recipientLabel !== initial.recipientLabel || draft.qrImageUrl !== initial.qrImageUrl);
  const save = useMutation({
    mutationFn: async () => {
      if ('code' in draft) await savePlan(draft, reason.trim());
      else if (isCountryMethod(draft)) await savePaymentMethod(draft, reason.trim());
      else await saveGateway(draft, reason.trim());
    },
    onSuccess: onSaved,
    retry: false,
  });
  const invalid =
    reason.trim().length < 3 ||
    (walletChanged && (!walletConfirmed || !qrValid)) ||
    ('code' in draft
      ? !draft.nameAr.trim() || !draft.nameEn.trim() || !hasAnnualPrice(draft)
      : !validDestination(draft, qrValid));
  return (
    <form
      className="ap-card ap-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid && !save.isPending) save.mutate();
      }}
    >
      <div className="ap-row">
        <h3 tabIndex={-1} autoFocus>
          {'code' in initial ? (
            `${ar ? 'تعديل' : 'Edit'} ${planName(initial, lang)}`
          ) : isCountryMethod(initial) ? (
            <>
              {initial.version ? (ar ? 'تعديل' : 'Edit') : ar ? 'إضافة' : 'Add'}{' '}
              <bdi>{methodName(initial, lang) || (ar ? 'وسيلة دفع' : 'payment method')}</bdi> ·{' '}
              {countryName(initial.countryCode, lang)}
            </>
          ) : ar ? (
            'إعدادات شام كاش'
          ) : (
            'ShamCash settings'
          )}
          {initial.version > 0 && (
            <>
              {' '}
              · {ar ? 'إصدار' : 'Version'} {initial.version}
            </>
          )}
        </h3>
        <button type="button" className="ap-button" onClick={onCancel} disabled={save.isPending}>
          {ar ? 'إلغاء' : 'Cancel'}
        </button>
      </div>
      <fieldset className="ap-stack" disabled={save.isPending}>
        {'code' in draft ? (
          <PlanFields
            plan={draft}
            patch={(values) => setDraft((current) => ({ ...current, ...values }))}
          />
        ) : (
          <GatewayFields
            config={draft}
            patch={(values) => {
              if ('recipientLabel' in values || 'qrImageUrl' in values) setWalletConfirmed(false);
              setDraft((current) => ({ ...current, ...values }));
            }}
            onValidityChange={setQrValid}
          />
        )}
        {walletChanged && (
          <label className="ap-check">
            <input
              type="checkbox"
              required
              disabled={!qrValid}
              checked={walletConfirmed}
              onChange={(event) => setWalletConfirmed(event.target.checked)}
            />
            {ar
              ? 'تحقّقت من حساب المستلم في شام كاش وأعتمد هذه المحفظة.'
              : 'I verified the recipient in ShamCash and approve this wallet.'}
          </label>
        )}
        <label>
          {ar ? 'سبب التعديل' : 'Reason for change'}
          <textarea
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              ar
                ? 'يظهر في سجل التغييرات (3 أحرف على الأقل)'
                : 'Shown in the audit history (at least 3 characters)'
            }
          />
        </label>
        {'code' in draft && (
          <p className="ap-hint">
            {ar
              ? 'تسري قواعد الباقة على المهنيين الحاليين. إيقاف البيع يحفظ فترات الاشتراك المدفوعة.'
              : 'Rule changes apply to current members. Closing sales preserves paid periods.'}
          </p>
        )}
        {save.isError && (
          <p role="alert" className="ap-notice ap-bad">
            {describeError(save.error, lang)}
          </p>
        )}
        <button className="ap-button ap-primary" type="submit" disabled={invalid}>
          {save.isPending
            ? ar
              ? 'جارٍ الحفظ…'
              : 'Saving…'
            : ar
              ? 'حفظ التغييرات'
              : 'Save changes'}
        </button>
      </fieldset>
    </form>
  );
}
