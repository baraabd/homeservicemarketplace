import { Link, useLocation, useSearchParams } from 'react-router';
import { Search, UserPlus } from 'lucide-react';
import type {
  ProgramReport,
  ProgramRow,
  ProgramSettings,
  RewardKind,
} from '@homeservicemarketplace/contracts';
import { governorateLabel } from '../programs/governorates';
import { type Decision, type programFilters, statuses, useProgramText } from './programs';

type Filter = ReturnType<typeof programFilters>;
type Open = (action: Decision) => void;

function grantEnabled(kind: RewardKind, settings: ProgramSettings) {
  if (kind === 'FOUNDER') return false;
  return settings.referralsEnabled && (kind !== 'AMBASSADOR' || settings.ambassadorsEnabled);
}

export function ProgramLedger({
  filters,
  report,
  open,
}: {
  filters: Filter;
  report: ProgramReport;
  open: Open;
}) {
  const { t, num, states, tabs } = useProgramText();
  const [, setParams] = useSearchParams();
  const { tab, q, status } = filters;
  const { total, page, pageSize, rows, settings } = report;
  const descriptions = {
    ambassadors: t(
      'Weekly progress counts qualified referrals over the last seven days.',
      'يقيس التقدم الأسبوعي عدد الإحالات المؤهلة في آخر سبعة أيام.',
    ),
    founders: t(
      'Places are assigned in order of approval. A revoked offer still uses its place.',
      'تُمنح المقاعد حسب ترتيب اعتماد المهنيين. لا يُعاد استخدام المقعد بعد إلغاء العرض.',
    ),
    referrals: t(
      'Qualification requires an approved professional and a completed booking with an independent customer.',
      'تتأهل الإحالة بعد اعتماد المهني المدعو وإتمام حجز مع عميل مستقل.',
    ),
    rewards: t(
      'Review the plan and term before granting a reward. Paused programs cannot issue new rewards.',
      'راجع الباقة والمدة قبل الاعتماد. لا يمكن منح مكافأة جديدة لبرنامج متوقف.',
    ),
  };
  function change(patch: Partial<Filter>) {
    const next = new URLSearchParams({ tab });
    for (const [k, v] of Object.entries({ q, status, ...patch })) if (v) next.set(k, String(v));
    setParams(next);
  }
  return (
    <section className="ar-card ar-stack">
      <header className="pg-row">
        <div>
          <h3 className="ar-heading">
            {tabs[tab]} · {num(total)}
          </h3>
          <p className="ar-muted">{descriptions[tab]}</p>
        </div>
        {tab === 'ambassadors' && report.canManage && settings.ambassadorsEnabled && (
          <button
            type="button"
            className="ar-button ar-button-primary"
            onClick={() => open({ kind: 'appoint' })}
          >
            <UserPlus aria-hidden size={17} />
            {t('Appoint ambassador', 'تعيين سفير')}
          </button>
        )}
      </header>
      <form
        className="pg-filter"
        role="search"
        key={tab}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          change({ q: String(form.get('q')).trim() });
        }}
      >
        <input
          key={q ?? ''}
          name="q"
          maxLength={80}
          className="ar-input"
          type="search"
          defaultValue={q}
          aria-label={t('Professional or city', 'المهني أو المدينة')}
          placeholder={t('Search by name or city', 'ابحث بالاسم أو المدينة')}
        />
        <select
          className="ar-input"
          aria-label={t('Filter by status', 'تصفية حسب الحالة')}
          value={status ?? ''}
          onChange={(e) => change({ status: statuses[tab].find((s) => s === e.target.value) })}
        >
          <option value="">{t('All statuses', 'جميع الحالات')}</option>
          {statuses[tab].map((s) => (
            <option key={s} value={s}>
              {states[s]}
            </option>
          ))}
        </select>
        <button className="ar-button">
          <Search size={16} aria-hidden />
          {t('Search', 'بحث')}
        </button>
        {(q || status) && (
          <Link className="ar-button" to={'/admin/programs?tab=' + tab}>
            {t('Clear', 'مسح')}
          </Link>
        )}
      </form>
      {rows.length ? (
        <ul className="pg-ledger">
          {rows.map((row) => (
            <RecordItem key={row.id} row={row} report={report} open={open} tab={tab} />
          ))}
        </ul>
      ) : (
        <p className="ar-banner" role="status">
          {q || status
            ? t(
                'No matching records. Try another name or status.',
                'لا توجد نتائج مطابقة. جرّب اسماً أو حالة أخرى.',
              )
            : t('No records on this page yet.', 'لا توجد سجلات في هذه الصفحة حالياً.')}
        </p>
      )}
      {(page > 1 || total > pageSize) && (
        <nav className="pg-row" aria-label={t('Program results', 'صفحات نتائج البرامج')}>
          <button
            type="button"
            className="ar-button"
            disabled={page <= 1}
            onClick={() => change({ page: page - 1 })}
          >
            {t('Previous', 'السابق')}
          </button>
          <span>
            {t('Page', 'الصفحة')} {num(page)}
          </span>
          <button
            type="button"
            className="ar-button"
            disabled={page * pageSize >= total}
            onClick={() => change({ page: page + 1 })}
          >
            {t('Next', 'التالي')}
          </button>
        </nav>
      )}
    </section>
  );
}

const tones = {
  PENDING: 'warning',
  ACTIVE: 'success',
  GRANTED: 'success',
  QUALIFIED: 'success',
  REJECTED: 'danger',
  SUSPENDED: 'warning',
  REVOKED: 'danger',
};

function RecordItem({
  row,
  report,
  tab,
  open,
}: {
  row: ProgramRow;
  report: ProgramReport;
  tab: Filter['tab'];
  open: Open;
}) {
  const { t, ar, num, date, states, kinds, plans } = useProgramText();
  const { status, reward, ambassador } = row;
  const { settings, canManage } = report;
  const location = useLocation();
  const profile =
    '/admin/providers/' +
    encodeURIComponent(row.providerProfileId) +
    '?returnTo=' +
    encodeURIComponent(location.pathname + location.search);
  return (
    <li className="pg-record" aria-label={row.name}>
      <div>
        <Link to={profile} className="pg-name">
          <bdi>{row.name}</bdi>
        </Link>
        <p className="ar-muted">
          {row.city && (
            <>
              <bdi>{row.city}</bdi> ·{' '}
            </>
          )}
          <time dateTime={row.createdAt}>{date(row.createdAt)}</time>
        </p>
      </div>
      <div>
        <span className={'ar-badge ar-badge-' + tones[status]}>{states[status]}</span>
        {ambassador && (
          <>
            <p>
              {governorateLabel(ambassador.governorate, ar)} · <bdi>{ambassador.area}</bdi>
            </p>
            <p className="ar-muted">
              {t('Weekly goal', 'الهدف الأسبوعي')}{' '}
              <bdi dir="ltr">
                {num(ambassador.weeklyQualified)} / {num(settings.weeklyGoal)}
              </bdi>
            </p>
            <progress
              value={ambassador.weeklyQualified}
              max={settings.weeklyGoal}
              aria-label={t('Weekly referrals', 'الإحالات الأسبوعية')}
            />
          </>
        )}
        {row.referredName && (
          <p>
            {t('Invited professional', 'المهني المدعو')} · <bdi>{row.referredName}</bdi>
          </p>
        )}
        {reward && (
          <>
            <p>
              {kinds[reward.kind]} · <bdi>{plans[reward.planCode]}</bdi> · {num(reward.days)}{' '}
              {t('days', 'يوم')}
            </p>
            {reward.startsAt && reward.endsAt && (
              <p className="ar-muted">
                {date(reward.startsAt)} {t('to', 'إلى')} {date(reward.endsAt)}
              </p>
            )}
          </>
        )}
        {row.bookingId && (
          <Link
            className="ar-button"
            to={'/admin/marketplace/bookings/' + encodeURIComponent(row.bookingId)}
          >
            {t('Check booking', 'التحقق من الحجز')}
          </Link>
        )}
        {row.reason && (
          <details>
            <summary>{t('Decision reason', 'سبب القرار')}</summary>
            <p dir="auto">{row.reason}</p>
          </details>
        )}
      </div>
      {canManage && (
        <div className="ar-actions">
          {ambassador && (
            <button
              className="ar-button"
              type="button"
              onClick={() => open({ kind: 'ambassador', row })}
            >
              {status === 'PENDING'
                ? t('Review application', 'مراجعة الطلب')
                : t('Manage ambassador', 'إدارة السفير')}
            </button>
          )}
          {tab === 'referrals' && status !== 'REJECTED' && (
            <button
              type="button"
              className="ar-button ar-button-danger"
              onClick={() => open({ kind: 'reject', row })}
            >
              {t('Reject referral', 'رفض الإحالة')}
            </button>
          )}
          {reward && status === 'PENDING' && (
            <button
              type="button"
              className="ar-button ar-button-primary"
              disabled={!grantEnabled(reward.kind, settings)}
              onClick={() => open({ kind: 'grant', row })}
            >
              {t('Grant reward', 'منح المكافأة')}
            </button>
          )}
          {reward && status !== 'REVOKED' && (
            <button
              type="button"
              className="ar-button ar-button-danger"
              onClick={() => open({ kind: 'revoke', row })}
            >
              {t('Revoke reward', 'إلغاء المكافأة')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
