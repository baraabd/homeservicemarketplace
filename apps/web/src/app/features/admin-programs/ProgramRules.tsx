import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { ProgramReport, ProgramSettings, RewardPlan } from '@homeservicemarketplace/contracts';
import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';
import { type Decision, useProgramText } from './programs';

type Switch = 'ambassadorsEnabled' | 'referralsEnabled' | 'foundersEnabled';
type Field = Exclude<keyof ProgramSettings, Switch | 'planCode' | 'version'>;

export function ProgramRules({
  report,
  open,
}: {
  report: ProgramReport;
  open: (action: Decision) => void;
}) {
  const { t, num, tabs, plans } = useProgramText();
  const { settings, canManage } = report;
  const [draft, setDraft] = useState(settings);
  const fields: Record<Field, [string, number, number]> = {
    founderLimit: [
      t('Founder places', 'عدد مقاعد المؤسسين'),
      Math.max(1, report.founderCount),
      100000,
    ],
    founderMonths: [t('Free months', 'أشهر الاشتراك المجاني'), 1, 12],
    weeklyGoal: [t('Weekly referral goal', 'هدف الإحالات الأسبوعي'), 1, 100],
    ambassadorDays: [t('Extra days per ambassador referral', 'أيام إضافية لكل إحالة سفير'), 0, 365],
    referralDays: [t('Days per qualified referral', 'أيام لكل إحالة مؤهلة'), 1, 365],
    milestoneCount: [t('Referrals per bonus', 'عدد الإحالات لكل مكافأة إضافية'), 1, 100],
    milestoneDays: [t('Bonus days', 'أيام المكافأة الإضافية'), 0, 365],
  };
  const invalid = (name: Field) =>
    !Number.isInteger(draft[name]) ||
    draft[name] < fields[name][1] ||
    draft[name] > fields[name][2];
  const changed = (Object.keys(settings) as (keyof ProgramSettings)[]).some(
    (key) => draft[key] !== settings[key],
  );
  const groups: { id: Switch; title: string; description: string; inputs: Field[] }[] = [
    {
      id: 'foundersEnabled',
      title: tabs.founders,
      description:
        t(
          'The first eligible professionals receive this offer automatically. Places used, including revoked offers',
          'يحصل أول المهنيين المؤهلين على العرض تلقائياً. المقاعد المستخدمة بما فيها العروض الملغاة',
        ) +
        ' · ' +
        num(report.founderCount),
      inputs: ['founderLimit', 'founderMonths'],
    },
    {
      id: 'referralsEnabled',
      title: tabs.referrals,
      description: t(
        'A bonus repeats after each group of qualified referrals. Set bonus days to zero to disable it.',
        'تتكرر المكافأة عند اكتمال كل مجموعة من الإحالات المؤهلة. اجعل أيام المكافأة الإضافية صفراً لإيقافها.',
      ),
      inputs: ['referralDays', 'milestoneCount', 'milestoneDays'],
    },
    {
      id: 'ambassadorsEnabled',
      title: tabs.ambassadors,
      description: t(
        'The weekly target tracks progress only. Extra days require active referrals. Set to zero to disable the bonus.',
        'الهدف الأسبوعي لمتابعة الأداء فقط. تتطلب الأيام الإضافية تفعيل الإحالات. اجعلها صفراً لإيقاف المكافأة.',
      ),
      inputs: ['weeklyGoal', 'ambassadorDays'],
    },
  ];
  return (
    <form
      className="ar-card ar-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (canManage && changed && !Object.keys(fields).some((key) => invalid(key as Field)))
          open({ kind: 'settings', values: draft });
      }}
    >
      <div>
        <h3 className="ar-heading">{tabs.settings}</h3>
        <p className="ar-muted">
          {t(
            'Changes apply to new rewards. Pausing a program preserves benefits already granted.',
            'تسري التعديلات على المكافآت الجديدة. يحتفظ المستفيدون بالمزايا الممنوحة عند إيقاف البرنامج.',
          )}
        </p>
      </div>
      <label className="ar-label">
        {t('Reward plan', 'باقة المكافآت')}
        <select
          className="ar-input"
          disabled={!canManage}
          value={draft.planCode}
          onChange={(e) => setDraft({ ...draft, planCode: e.target.value as RewardPlan })}
        >
          {Object.entries(plans).map(([code, title]) => (
            <option key={code} value={code}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {groups.map(({ id, title, description, inputs }) => (
        <fieldset key={id} className="ar-correction" disabled={!canManage}>
          <legend>
            <label className="pg-toggle">
              <input
                type="checkbox"
                role="switch"
                disabled={!canManage}
                checked={draft[id]}
                onChange={(e) => setDraft({ ...draft, [id]: e.target.checked })}
              />
              {title}
            </label>
          </legend>
          <p className="ar-muted">{description}</p>
          <div className="pg-fields">
            {inputs.map((key) => {
              const [label, min, max] = fields[key];
              const error = invalid(key);
              return (
                <label className="ar-label" key={key}>
                  {label}
                  <input
                    className="ar-input"
                    required
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    aria-label={label}
                    aria-invalid={error}
                    aria-describedby={key + '-limit'}
                    value={Number.isNaN(draft[key]) ? '' : draft[key]}
                    maxLength={String(max).length}
                    onChange={(e) => {
                      const value = normalizeDecimalDigits(e.currentTarget.value);
                      if (/^\d*$/.test(value))
                        setDraft({ ...draft, [key]: value ? Number(value) : NaN });
                    }}
                  />
                  <small id={key + '-limit'}>
                    {error && t('Enter a value between ', 'أدخل قيمة بين ')}
                    {num(min)} – {num(max)}
                  </small>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {canManage && (
        <div className="ar-actions">
          <button
            type="submit"
            className="ar-button ar-button-primary"
            disabled={!changed || (Object.keys(fields) as Field[]).some(invalid)}
          >
            <SlidersHorizontal aria-hidden size={16} />
            {t('Review changes', 'مراجعة التعديلات')}
          </button>
          <button
            type="button"
            className="ar-button"
            disabled={!changed}
            onClick={() => setDraft(settings)}
          >
            {t('Discard changes', 'تجاهل التعديلات')}
          </button>
        </div>
      )}
    </form>
  );
}
