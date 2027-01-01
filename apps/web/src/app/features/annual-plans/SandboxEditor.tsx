import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type {
  AnnualPlan,
  AnnualPlanCode,
  AnnualSandboxChange,
  AnnualSandboxView,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { planName } from './display';
import { testLimits } from './plan-benefits';
import { PlanMedal } from './PlanCard';

function focusReview(element: HTMLHeadingElement | null) {
  element?.focus();
}

function LimitComparison({ current, target }: { current: AnnualPlan; target?: AnnualPlan }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const after = target && target.code !== current.code ? testLimits(target, lang) : null;
  return (
    <section className="sb-limits">
      <h4>{ar ? 'حدود الباقة' : 'Plan limits'}</h4>
      <table>
        <thead>
          <tr>
            <th scope="col">{ar ? 'الميزة' : 'Benefit'}</th>
            <th scope="col">
              <bdi>{planName(current, lang)}</bdi>
            </th>
            {after && target && (
              <th scope="col">
                <bdi>{planName(target, lang)}</bdi>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {testLimits(current, lang).map(({ label, value }, i) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{value}</td>
              {after && (
                <td>{after[i].value !== value ? <strong>{after[i].value}</strong> : value}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ap-hint">
        {ar
          ? 'تبقى حدود منطقة العمل والتخصصات المعتمدة سارية.'
          : 'Approved area and specialty limits still apply.'}
      </p>
    </section>
  );
}

interface Props {
  view: AnnualSandboxView;
  plans: AnnualPlan[];
  busy: boolean;
  updating: boolean;
  submit: (change: AnnualSandboxChange) => void;
}

export function SandboxEditor({ view, plans, busy, updating, submit }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [action, setAction] = useState<AnnualSandboxChange['action']>('GRANT');
  const [code, setCode] = useState<AnnualPlanCode>();
  const [duration, setDuration] = useState('7');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState<AnnualSandboxChange>();
  const granting = action === 'GRANT';
  const days = Number(duration);
  const target = plans.find((p) => p.code === (granting ? code : 'basic') && p.isActive);
  const validDuration = Number.isInteger(days) && days >= 1 && days <= 365;
  const validReason = Array.from(reason.trim()).length >= 5 && reason.length <= 500;
  const ready =
    !busy && !updating && validReason && (granting ? target && validDuration : !!view.simulation);
  const actions = {
    GRANT: ar ? 'تجربة باقة' : 'Test a plan',
    EXPIRE: ar ? 'محاكاة الانتهاء' : 'Simulate expiry',
    REVERT: ar ? 'إلغاء التجربة' : 'Revert test',
  };
  if (review)
    return (
      <section className="ap-card ap-stack" aria-labelledby="sb-review">
        <h4 id="sb-review" tabIndex={-1} ref={focusReview}>
          {ar ? 'تأكيد التغيير التجريبي' : 'Confirm test change'}
        </h4>
        <dl className="ap-list">
          <div>
            <dt>{ar ? 'المهني' : 'Provider'}</dt>
            <dd>
              <bdi>{view.provider.displayName}</bdi> ·{' '}
              <bdi>{view.provider.publicCode ?? view.provider.id}</bdi>
            </dd>
          </div>
          <div>
            <dt>{ar ? 'الإجراء' : 'Action'}</dt>
            <dd>{actions[review.action]}</dd>
          </div>
          {target && (
            <div>
              <dt>{ar ? 'الباقة بعد التأكيد' : 'Resulting plan'}</dt>
              <dd>
                <bdi>{planName(target, lang)}</bdi>
              </dd>
            </div>
          )}
          {review.action === 'GRANT' && (
            <div>
              <dt>{ar ? 'المدة بالأيام' : 'Duration in days'}</dt>
              <dd>{review.durationDays}</dd>
            </div>
          )}
          <div>
            <dt>{ar ? 'السبب' : 'Reason'}</dt>
            <dd>
              <bdi>{review.reason}</bdi>
            </dd>
          </div>
        </dl>
        {view.simulation && granting && (
          <p className="ap-notice ap-wait">
            {ar
              ? 'تحل التجربة الجديدة محل المدة الحالية فور التأكيد.'
              : 'This test immediately replaces the current test period.'}
          </p>
        )}
        <div className="ap-row">
          <button
            type="button"
            className="ap-button"
            disabled={busy}
            onClick={() => setReview(undefined)}
          >
            {ar ? 'رجوع للتعديل' : 'Back to edit'}
          </button>
          <button
            type="button"
            className={granting ? 'ap-button ap-primary' : 'ap-button ap-danger'}
            disabled={!ready}
            onClick={() => submit(review)}
          >
            <Check size={16} aria-hidden />
            {busy ? (ar ? 'جارٍ الحفظ…' : 'Saving…') : ar ? 'تأكيد التغيير' : 'Confirm change'}
          </button>
        </div>
      </section>
    );
  return (
    <form
      className="ap-card sb-workspace"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        const base = { expectedVersion: view.version, reason: reason.trim() };
        if (action !== 'GRANT') setReview({ ...base, action });
        else if (target)
          setReview({
            ...base,
            action,
            planCode: target.code,
            durationDays: days,
            planVersion: target.version,
          });
      }}
    >
      <div className="ap-stack">
        {view.simulation && (
          <fieldset>
            <legend>{ar ? 'الإجراء' : 'Action'}</legend>
            <div className="sb-options">
              {(Object.keys(actions) as (keyof typeof actions)[]).map((key) => (
                <button
                  type="button"
                  className="ap-button"
                  key={key}
                  aria-pressed={action === key}
                  onClick={() => setAction(key)}
                >
                  {actions[key]}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {granting ? (
          <>
            <fieldset>
              <legend>{ar ? 'اختر باقة للتجربة' : 'Choose a plan to test'}</legend>
              <div className="sb-plans">
                {plans.map((plan) => (
                  <label key={plan.code} className="sb-tier">
                    <input
                      type="radio"
                      name="test-plan"
                      required
                      checked={code === plan.code}
                      onChange={() => setCode(plan.code)}
                      disabled={!plan.isActive}
                    />
                    <PlanMedal plan={plan} />
                    <span>
                      <bdi>{planName(plan, lang)}</bdi>
                      {!plan.isActive && <small>{ar ? 'غير متاحة' : 'Unavailable'}</small>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>{ar ? 'مدة التجربة بالأيام' : 'Test duration in days'}</legend>
              <div className="sb-options">
                {[1, 7, 30, 365].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="ap-button"
                    aria-pressed={days === preset}
                    onClick={() => setDuration(String(preset))}
                  >
                    {preset}
                  </button>
                ))}
                <label className="sb-custom">
                  <span>{ar ? 'مخصّصة' : 'Custom'}</span>
                  <input
                    aria-label={ar ? 'عدد الأيام من 1 إلى 365' : 'Days from 1 to 365'}
                    type="number"
                    min={1}
                    max={365}
                    step={1}
                    required
                    inputMode="numeric"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                  />
                </label>
              </div>
              {!validDuration && (
                <p className="ap-hint" role="status">
                  {ar ? 'أدخل عددًا صحيحًا من 1 إلى 365.' : 'Enter a whole number from 1 to 365.'}
                </p>
              )}
            </fieldset>
          </>
        ) : (
          <p className="ap-notice ap-wait" role="status">
            {action === 'EXPIRE'
              ? ar
                ? 'يعود الحساب للمجانية الآن ويُسجّل انتهاء التجربة لاختبار سلوك نهاية الاشتراك.'
                : 'Restore free access now and record an expiry to test end-of-term behavior.'
              : ar
                ? 'تُلغى التجربة فورًا ويعود الحساب للباقة المجانية.'
                : 'Stop this test now and restore the free plan.'}
          </p>
        )}
        <label>
          <span className="ap-row">
            {ar ? 'سبب التغيير' : 'Reason for change'}{' '}
            <span className="ap-hint" aria-hidden dir="ltr">
              {reason.trim().length} / 500
            </span>
          </span>
          <textarea
            dir="auto"
            required
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              ar
                ? 'اكتب 5 أحرف على الأقل لسجل التجارب'
                : 'At least 5 characters for the test history'
            }
          />
        </label>
      </div>
      <LimitComparison current={view.current} target={target} />
      <div className="sb-footer ap-row">
        <span className="ap-hint">
          {ar ? 'ستراجع التفاصيل قبل الحفظ.' : 'Review details before saving.'}
        </span>
        <button type="submit" className="ap-button ap-primary" disabled={!ready}>
          {ar ? 'مراجعة التغيير' : 'Review change'}
          <ArrowRight size={16} className="rtl:rotate-180" aria-hidden />
        </button>
      </div>
    </form>
  );
}
