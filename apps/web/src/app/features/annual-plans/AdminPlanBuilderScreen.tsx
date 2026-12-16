import { lazy, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock3,
  FlaskConical,
  Layers3,
  Pencil,
  WalletCards,
  Receipt,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  AnnualPlan,
  AnnualPlanAudit,
  ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { annualKeys, getCatalog, getReviewQueue } from './annual-plans.api';
import { changedFields } from './audit';
import { dateLabel, describeError, planName } from './display';
import { PlanEditor } from './PlanEditor';
import { CommissionBadge, PlanCard } from './PlanCard';
import { PaymentReview } from './PaymentReview';
import { usePendingPaymentsCount } from './usePendingPaymentsCount';
import { PaymentMethods } from './PaymentMethods';
import { isCountryMethod, methodName } from './payment-settings';
import './annual-plans.css';

const SpecialtyQueue = lazy(() =>
  import('../specialties/SpecialtyQueue').then((module) => ({
    default: module.SpecialtyQueue,
  })),
);
const CashJobsMonitor = lazy(() =>
  import('./CashJobsMonitor').then((module) => ({ default: module.CashJobsMonitor })),
);

function History({ items }: { items: AnnualPlanAudit[] }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <section className="ap-stack">
      <h3>{ar ? 'سجل تغييرات الباقات والدفع' : 'Plan and payment settings history'}</h3>
      {!items.length && (
        <p className="ap-notice">{ar ? 'لم تُسجّل تغييرات بعد.' : 'No changes recorded yet.'}</p>
      )}
      {items.map((item) => {
        const changes = changedFields(item.previous, item.next, lang);
        return (
          <details className="ap-card" key={item.id}>
            <summary>
              <bdi>
                {'code' in item.next ? planName(item.next, lang) : methodName(item.next, lang)}
              </bdi>{' '}
              {'code' in item.next ? null : (
                <bdi>{isCountryMethod(item.next) ? item.next.countryCode : 'SY'}</bdi>
              )}{' '}
              · {ar ? 'إصدار' : 'Version'} {item.version} · {dateLabel(item.createdAt, lang)}
            </summary>
            <p>
              <bdi>{item.reason}</bdi>
            </p>
            <p className="ap-hint">
              {ar ? 'بواسطة' : 'By'} <bdi>{item.changedByAdminId}</bdi>
            </p>
            <dl className="ap-list">
              {changes.map(({ key, label, previous, next }) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    <del>
                      <bdi>{previous}</bdi>
                    </del>{' '}
                    ·{' '}
                    <strong>
                      <bdi>{next}</bdi>
                    </strong>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        );
      })}
    </section>
  );
}

const SubscriptionSandbox = lazy(() =>
  import('./SubscriptionSandbox').then((module) => ({ default: module.SubscriptionSandbox })),
);

type Panel = 'sandbox' | 'plans' | 'gateway' | 'payments' | 'history' | 'specialties' | 'jobs';

export function AdminPlanBuilderScreen({
  initialPanel = 'plans',
}: {
  initialPanel?: 'plans' | 'payments';
}) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { user } = useAuth();
  const client = useQueryClient();
  const id = user?.id ?? '';
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [country, setCountry] = useState('SY');
  const [editing, setEditing] = useState<AnnualPlan | ShamCashConfig>();
  const [saved, setSaved] = useState(false);
  const enabled = !!user?.roles?.includes('admin');
  const catalog = useQuery({
    queryKey: annualKeys.admin(id),
    queryFn: ({ signal }) => getCatalog(signal),
    enabled,
    retry: false,
    staleTime: 0,
  });
  const queue = useInfiniteQuery({
    queryKey: annualKeys.queue(id),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => getReviewQueue(signal, pageParam),
    // Recent decisions are only on the first page. Always advance from a pending order.
    getNextPageParam: (page) =>
      page.filter((entry) => entry.status === 'pending_review').at(-1)?.id,
    enabled: enabled && panel === 'payments',
    retry: false,
    refetchInterval: (query) => (query.state.error ? false : 30000),
    gcTime: 0,
  });
  const pendingTotal = usePendingPaymentsCount(enabled ? id : undefined, false);
  const proofs = queue.data?.pages.flat();
  const count = pendingTotal ?? proofs?.filter((p) => p.status === 'pending_review').length;
  const sandboxEnabled =
    catalog.data?.paymentMode === 'SANDBOX' && catalog.data.sandboxEnabled === true;
  const methods = catalog.data?.methods;
  const manualShamCash = country === 'SY' && catalog.data?.manualReviewEnabled;
  const tabs = [
    ['plans', Layers3, ar ? 'الباقات' : 'Plans'],
    ['sandbox', FlaskConical, ar ? 'اختبار الاشتراكات' : 'Test subscriptions'],
    ['payments', Receipt, ar ? 'طلبات الشراء' : 'Receipts'],
    [
      'gateway',
      WalletCards,
      methods ? (ar ? 'وسائل الدفع' : 'Payment methods') : ar ? 'شام كاش' : 'ShamCash',
    ],
    ['history', Clock3, ar ? 'سجل التغييرات' : 'History'],
    ['specialties', ShieldCheck, ar ? 'التخصصات' : 'Specialties'],
    ['jobs', Clock3, ar ? 'الأعمال النقدية' : 'Cash jobs'],
  ] as const;
  const active = catalog.data?.plans.filter((p) => p.isActive) ?? [];
  const closed = catalog.data?.plans.filter((p) => !p.isActive) ?? [];
  const edit = (plan: AnnualPlan | ShamCashConfig) => {
    setSaved(false);
    setEditing(plan);
  };
  const cancel = () => {
    setEditing(undefined);
    if (!methods && panel === 'gateway') setPanel('plans');
  };
  const onSaved = async () => {
    await client.invalidateQueries({ queryKey: annualKeys.admin(id) });
    cancel();
    setSaved(true);
  };
  const renderPlan = (plan: AnnualPlan) => (
    <PlanCard key={plan.code} plan={plan} showVersion>
      <button
        className="ap-button"
        type="button"
        onClick={() => edit(plan)}
        aria-label={`${ar ? 'تعديل' : 'Edit'} ${planName(plan, lang)}`}
      >
        <Pencil size={15} aria-hidden />
        {ar ? 'تعديل الباقة' : 'Edit plan'}
      </button>
    </PlanCard>
  );
  if (!enabled) return null;
  return (
    <section
      aria-label={ar ? 'باقات المهنيين' : 'Provider plans'}
      lang={lang}
      dir={dir}
      className="ap-surface ap-stack"
    >
      <div className="ap-row">
        <div>
          <h2>{ar ? 'اشتراكات المهنيين' : 'Provider subscriptions'}</h2>
          <p className="ap-hint">{ar ? 'باقات سنوية بالدولار' : 'Annual plans in USD'}</p>
        </div>
        <CommissionBadge />
      </div>
      {(!editing || catalog.isError) && (
        <div className="ap-tabs">
          {tabs
            .filter(([key]) => key !== 'sandbox' || sandboxEnabled)
            .map(([key, Icon, title]) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === panel}
                onClick={() => {
                  setPanel(key);
                  setSaved(false);
                  if (key === 'gateway' && !methods && catalog.data) edit(catalog.data.shamCash);
                }}
              >
                <Icon size={16} aria-hidden />
                {title}
                {key === 'payments' && !!count && <span className="ap-count">{count}</span>}
              </button>
            ))}
          <button
            type="button"
            onClick={() => {
              void catalog.refetch();
              if (panel === 'payments') void queue.refetch();
              void client.invalidateQueries({ queryKey: annualKeys.pending(id) });
              if (panel === 'sandbox')
                void client.invalidateQueries({ queryKey: annualKeys.sandbox(id) });
            }}
            disabled={catalog.isFetching || queue.isFetching}
            aria-label={ar ? 'تحديث بيانات الاشتراك' : 'Refresh subscription data'}
          >
            <RefreshCw size={16} aria-hidden />
          </button>
        </div>
      )}
      {catalog.data?.paymentMode === 'DISABLED' && (
        <p className="ap-notice ap-wait" role="status">
          {ar
            ? 'التحصيل الفعلي معطّل على الخادم. يمكنك إعداد الباقات ووسائل الدفع وحفظها.'
            : 'Live collection is off on the server. You can still configure plans and payment details.'}
        </p>
      )}
      {catalog.data?.paymentMode === 'SANDBOX' && panel !== 'sandbox' && (
        <p className="ap-notice ap-wait" role="status">
          {ar
            ? 'بيئة اختبار. استخدم حسابات وروابط دفع وإيصالات تجريبية فقط.'
            : 'Test environment. Use only test accounts, test payment links and sample receipts.'}
        </p>
      )}
      {catalog.data?.manualReviewBlocked &&
        (panel === 'payments' || (manualShamCash && panel === 'gateway')) && (
          <p className="ap-notice ap-wait" role="alert">
            <strong>{ar ? 'مراجعة شام كاش متوقفة مؤقتًا' : 'ShamCash review is paused'}</strong>
            <span className="ap-lines">
              {ar
                ? ' رمز الدفع مخفي عن المهنيين. اطلب من المسؤول التقني التحقق من تحديث قاعدة بيانات الاشتراكات، ثم حدّث الصفحة. لا تطلب تحويلًا جديدًا.'
                : ' Providers cannot see the QR code. Ask your technical administrator to check the subscription database migration, then refresh. Do not request another transfer.'}
            </span>
          </p>
        )}
      {manualShamCash && !catalog.data?.manualReviewBlocked && panel === 'gateway' && (
        <p className="ap-notice" role="status">
          {ar
            ? 'مراجعة شام كاش يدوية. ارفع رمز حساب الشركة وتحقّق من المستلم قبل التفعيل. طابق كل تحويل مع كشف الحساب قبل اعتماد الاشتراك.'
            : 'Manual ShamCash review. Upload the company QR and verify the recipient before enabling it. Check each payment against the account statement before approval.'}
          {catalog.data?.scannerReady === false && (
            <span className="ap-lines">
              {ar
                ? ' تتطلب وسائل الدفع الأخرى تشغيل فاحص الإيصالات.'
                : ' Other payment methods require receipt scanning.'}
            </span>
          )}
        </p>
      )}
      {!manualShamCash && catalog.data?.scannerReady === false && panel === 'gateway' && (
        <p className="ap-notice ap-wait" role="status">
          {ar
            ? 'فحص الإيصالات متوقف على الخادم. يمكنك حفظ الإعدادات، وسيبقى إرسال الإيصالات متوقفًا حتى عودة الفحص.'
            : 'Receipt scanning is unavailable. You can save settings, but providers cannot submit receipts until scanning is restored.'}
        </p>
      )}
      {saved && (
        <p role="status" className="ap-notice ap-good">
          {ar
            ? 'تم حفظ التغييرات وتسجيل الإصدار الجديد.'
            : 'Changes saved and new version recorded.'}
        </p>
      )}
      {panel === 'specialties' ? (
        <AsyncBoundary>
          <SpecialtyQueue lang={lang} />
        </AsyncBoundary>
      ) : panel === 'jobs' ? (
        <AsyncBoundary>
          <CashJobsMonitor />
        </AsyncBoundary>
      ) : catalog.isError ? (
        <p role="alert" className="ap-notice ap-bad">
          {describeError(catalog.error, lang)}
        </p>
      ) : !catalog.data ? (
        <p role="status">{ar ? 'جارٍ تحميل الباقات…' : 'Loading plans…'}</p>
      ) : panel === 'gateway' && methods && !editing ? (
        <PaymentMethods
          shamCash={catalog.data.shamCash}
          methods={methods}
          country={country}
          onCountry={(code) => {
            setCountry(code);
            setSaved(false);
          }}
          onEdit={edit}
        />
      ) : editing || panel === 'gateway' ? (
        <PlanEditor
          initial={editing ?? catalog.data.shamCash}
          onCancel={cancel}
          onSaved={onSaved}
        />
      ) : panel === 'sandbox' ? (
        sandboxEnabled ? (
          <AsyncBoundary>
            <SubscriptionSandbox key={id} adminId={id} plans={catalog.data.plans} />
          </AsyncBoundary>
        ) : (
          <p role="alert" className="ap-notice">
            {ar
              ? 'اختبار الاشتراكات غير متاح في هذه البيئة.'
              : 'Subscription testing is unavailable in this environment.'}
          </p>
        )
      ) : panel === 'history' ? (
        <History items={catalog.data.history} />
      ) : panel === 'payments' ? (
        queue.isError ? (
          <p role="alert" className="ap-notice ap-bad">
            {describeError(queue.error, lang)}
          </p>
        ) : proofs ? (
          <PaymentReview
            pendingTotal={pendingTotal}
            loadMore={queue.hasNextPage ? () => void queue.fetchNextPage() : undefined}
            fetching={queue.isFetching}
            userId={id}
            proofs={proofs}
            plans={catalog.data.plans}
          />
        ) : (
          <p role="status">{ar ? 'جارٍ تحميل الإيصالات…' : 'Loading receipts…'}</p>
        )
      ) : (
        <>
          {catalog.data.paymentMode !== 'DISABLED' &&
            !catalog.data.shamCash.enabled &&
            !methods?.some((method) => method.enabled) && (
              <p className="ap-notice ap-wait">
                {ar
                  ? 'الدفع متوقف. اختر البلد وفعّل وسيلة دفع لاستقبال الاشتراكات المدفوعة.'
                  : 'Payments are paused. Choose a country and enable a payment method to accept subscriptions.'}
              </p>
            )}
          <div className="ap-plans">{active.map(renderPlan)}</div>
          {closed.length > 0 && (
            <details className="ap-card">
              <summary>
                {ar ? 'باقات غير متاحة للاشتراك' : 'Closed to new subscriptions'} ({closed.length})
              </summary>
              <div className="ap-plans">{closed.map(renderPlan)}</div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
