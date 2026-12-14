import type { ReactNode } from 'react';
import { Award, BadgeCheck, Building2, Crown, Leaf, ShieldCheck } from 'lucide-react';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { dateLabel, planName, usd, directoryLabels } from './display';
import type { Proof } from './annual-plans.api';

const icons = { basic: Leaf, pro: Award, pro_plus: Crown, business: Building2 };

export function CommissionBadge() {
  const { lang } = useLang();
  return (
    <span className="ap-chip ap-good">
      <ShieldCheck size={16} aria-hidden />
      {lang === 'ar' ? 'عمولة الخدمات: 0 ليرة سورية' : 'Service commission: 0 SYP'}
    </span>
  );
}

export function TransferStatus({ proof }: { proof: Proof }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const states = {
    approved: ar ? 'تم اعتماد الدفعة' : 'Payment approved',
    rejected: ar ? 'رُفض الإيصال' : 'Receipt rejected',
    pending_review: proof.settlementRecorded
      ? ar
        ? 'بانتظار الاعتماد الثاني'
        : 'Awaiting second review'
      : ar
        ? 'قيد المراجعة'
        : 'Under review',
  };
  return (
    <span
      className={`ap-chip ${proof.status === 'approved' ? 'ap-good' : proof.status === 'rejected' ? 'ap-bad' : 'ap-wait'}`}
    >
      {states[proof.status]}
    </span>
  );
}

export function TransferDetails({ proof }: { proof: Proof }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <div className="ap-stack ap-small">
      <dl className="ap-list">
        <div>
          <dt>{ar ? 'مرجع التحويل' : 'Transfer reference'}</dt>
          <dd>
            <bdi dir="ltr">{proof.transactionRef}</bdi>
          </dd>
        </div>
        <div>
          <dt>{ar ? 'حساب المستلم' : 'Recipient'}</dt>
          <dd>
            <bdi>{proof.recipient}</bdi>
          </dd>
        </div>
        {proof.indicativeSypShown !== null && (
          <div>
            <dt>{ar ? 'القيمة التقريبية' : 'Indicative amount'}</dt>
            <dd>
              {proof.indicativeSypShown.toLocaleString(lang)} {ar ? 'ل.س' : 'SYP'}
            </dd>
          </div>
        )}
        <div>
          <dt>{ar ? 'تاريخ الإرسال' : 'Submitted'}</dt>
          <dd>{dateLabel(proof.createdAt, lang)}</dd>
        </div>
        {proof.reviewedAt && (
          <div>
            <dt>{ar ? 'تاريخ القرار' : 'Reviewed'}</dt>
            <dd>{dateLabel(proof.reviewedAt, lang)}</dd>
          </div>
        )}
      </dl>
      {proof.adminNote && (
        <p className="ap-notice">
          {ar ? 'ملاحظة الإدارة' : 'Review note'} · <bdi>{proof.adminNote}</bdi>
        </p>
      )}
    </div>
  );
}

export function PlanCard({
  plan,
  children,
  current = false,
  showVersion = false,
}: {
  plan: AnnualPlan;
  children?: ReactNode;
  current?: boolean;
  showVersion?: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const Icon = icons[plan.code];
  const yes = ar ? 'متاح' : 'Included';
  const no = ar ? 'غير متاح' : 'Unavailable';
  return (
    <article className={`ap-card ap-plan ap-${plan.code}${current ? ' ap-current' : ''}`}>
      <div className="ap-row">
        <div className="ap-name">
          <span className="ap-medal">
            <Icon size={20} aria-hidden />
          </span>
          <h3>
            <bdi>{planName(plan, lang)}</bdi>
          </h3>
        </div>
        {current && (
          <span className="ap-chip ap-good">
            <BadgeCheck size={15} aria-hidden />
            {ar ? 'الحالية' : 'Current'}
          </span>
        )}
        {showVersion && (
          <span className="ap-hint">
            {ar ? 'إصدار' : 'Version'} {plan.version}
          </span>
        )}
      </div>
      <p className="ap-price">
        <strong>
          <bdi dir="ltr">
            {Number.isFinite(plan.annualPriceUsd) ? usd(plan.annualPriceUsd) : '—'}
          </bdi>
        </strong>{' '}
        {ar ? 'سنويًا' : 'per year'}
      </p>
      <dl className="ap-list">
        <div>
          <dt>{ar ? 'التخصصات' : 'Specialties'}</dt>
          <dd>{plan.maxSpecialties ?? (ar ? 'بلا حد' : 'Unlimited')}</dd>
        </div>
        <div>
          <dt>{ar ? 'نطاق العمل' : 'Coverage'}</dt>
          <dd>
            {plan.maxRadiusKm === null
              ? ar
                ? 'كامل المدينة'
                : 'Citywide'
              : `${plan.maxRadiusKm} ${ar ? 'كم' : 'km'}`}
          </dd>
        </div>
        <div>
          <dt>{ar ? 'ظهور الطلبات' : 'Map requests'}</dt>
          <dd>
            {plan.mapDelayMinutes === 0
              ? ar
                ? 'فوري'
                : 'Instant'
              : ar
                ? `بعد ${plan.mapDelayMinutes} دقيقة`
                : `After ${plan.mapDelayMinutes} min`}
          </dd>
        </div>
        <div>
          <dt>{ar ? 'أعمال متزامنة' : 'Active jobs'}</dt>
          <dd>{plan.maxConcurrentActiveJobs}</dd>
        </div>
        <div>
          <dt>{ar ? 'أعمال في الانتظار' : 'Queued jobs'}</dt>
          <dd>{plan.allowScheduledQueueWhenBusy ? plan.maxScheduledJobs : 0}</dd>
        </div>
        <div>
          <dt>{ar ? 'الحجز المباشر' : 'Direct booking'}</dt>
          <dd>{plan.directBookingEnabled ? yes : no}</dd>
        </div>
      </dl>
      <details>
        <summary>{ar ? 'مزايا إضافية' : 'More benefits'}</summary>
        <dl className="ap-list">
          <div>
            <dt>{ar ? 'الدليل' : 'Directory'}</dt>
            <dd>{directoryLabels(lang)[plan.directoryTier]}</dd>
          </div>
          <div>
            <dt>{ar ? 'مراجعة التخصص' : 'Specialty review'}</dt>
            <dd>
              {plan.specialtyApprovalMode === 'ai_auto'
                ? ar
                  ? 'تقييم بالذكاء الاصطناعي'
                  : 'AI screening'
                : ar
                  ? 'يدوية بأولوية منخفضة'
                  : 'Low-priority manual review'}
            </dd>
          </div>
          <div>
            <dt>{ar ? 'أولوية العروض' : 'Bid priority'}</dt>
            <dd>{plan.priorityBidPlacement ? yes : no}</dd>
          </div>
          <div>
            <dt>{ar ? 'تنبيهات عاجلة' : 'Priority alerts'}</dt>
            <dd>{plan.priorityAlerts ? yes : no}</dd>
          </div>
          <div>
            <dt>{ar ? 'صور معرض الأعمال' : 'Portfolio images'}</dt>
            <dd>{plan.maxPortfolioItems}</dd>
          </div>
          <div>
            <dt>{ar ? 'بطاقة QR' : 'QR card'}</dt>
            <dd>{plan.qrCardEnabled ? yes : no}</dd>
          </div>
        </dl>
      </details>
      {children && <div className="ap-actions">{children}</div>}
    </article>
  );
}
