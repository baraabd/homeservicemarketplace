import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  BadgeCheck,
  CircleCheck,
  Gift,
  Megaphone,
  RefreshCw,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import type { ProgramReport, ProgramTab } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { AdminSectionNav } from '../../components/admin/AdminSectionNav';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { programFilters, usePrograms, useProgramText, type Decision } from './programs';
import { ProgramLedger } from './ProgramLedger';
import { ProgramRules } from './ProgramRules';
import { DecisionDialog } from './DecisionDialog';
import './programs.css';

const icons = {
  ambassadors: Megaphone,
  founders: BadgeCheck,
  referrals: Users,
  rewards: Gift,
  settings: SlidersHorizontal,
} as const;

export default function ProgramsCenter() {
  const { user } = useAuth();
  const { t } = useProgramText();
  if (!user?.id || !user.roles.includes('admin'))
    return <p role="alert">{t('Administrator access required.', 'يلزم دور المدير.')}</p>;
  return <Workspace actor={user.id} key={user.id} />;
}

function Workspace({ actor }: { actor: string }) {
  const [params] = useSearchParams();
  const { t, ar, tabs } = useProgramText();
  const editing = params.get('tab') === 'settings';
  const filters = programFilters(editing ? new URLSearchParams() : params);
  const tab = editing ? 'settings' : filters.tab;
  const report = usePrograms(actor, filters);
  const data = report.isError ? undefined : report.data;
  const [action, setAction] = useState<Decision>();
  const [saved, setSaved] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  function open(next: Decision) {
    opener.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setSaved(false);
    setAction(next);
  }
  return (
    <section
      className="admin-review ar-stack pg-desk"
      aria-label={t('Professional programs', 'برامج المهنيين')}
    >
      <header className="pg-row">
        <h2 className="ar-title">{t('Professional programs', 'برامج المهنيين')}</h2>
        <div className="ar-actions">
          <button
            type="button"
            className="ar-button"
            disabled={report.isFetching}
            onClick={() => {
              setSaved(false);
              void report.refetch();
            }}
          >
            <RefreshCw aria-hidden size={16} /> {t('Refresh', 'تحديث')}
          </button>
          {data?.canManage &&
            !editing &&
            (data.settings.foundersEnabled || data.settings.referralsEnabled) && (
              <button
                type="button"
                className="ar-button"
                onClick={() => open({ kind: 'reconcile' })}
              >
                <CircleCheck aria-hidden size={16} />
                {t('Recheck eligibility', 'إعادة فحص الأهلية')}
              </button>
            )}
        </div>
      </header>
      {data && <Snapshot data={data} />}
      <AdminSectionNav
        label={t('Program sections', 'أقسام البرامج')}
        activeId={tab}
        items={(Object.keys(icons) as (ProgramTab | 'settings')[]).map((id) => ({
          id,
          icon: icons[id],
          label: tabs[id],
          to: '/admin/programs?tab=' + id,
        }))}
      />
      {report.isError ? (
        <DirectoryError isAr={ar} error={report.error} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <p role="status">{t('Loading programs…', 'جارٍ تحميل البرامج…')}</p>
      ) : (
        <>
          {!data.canManage && (
            <p className="ar-banner" role="status">
              {t(
                'Read only. Only the primary administrator can make changes.',
                'للعرض فقط. يملك المدير الرئيسي وحده صلاحية إجراء التعديلات.',
              )}
            </p>
          )}
          {saved && (
            <p className="ar-banner ar-banner-success" role="status">
              <CircleCheck size={18} aria-hidden />
              {t('Changes saved.', 'حُفظت التغييرات.')}
            </p>
          )}
          {editing ? (
            <ProgramRules key={data.settings.version} report={data} open={open} />
          ) : (
            <ProgramLedger report={data} filters={filters} open={open} />
          )}
          {action && data.canManage && (
            <DecisionDialog
              actor={actor}
              action={action}
              settings={data.settings}
              openerRef={opener}
              close={(success) => {
                setAction(undefined);
                setSaved(success);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function Snapshot({ data }: { data: ProgramReport }) {
  const { t, num } = useProgramText();
  const { counts, founderCount, settings } = data;
  const cards = [
    {
      id: 'ambassadors',
      title: t('Active ambassadors', 'السفراء النشطون'),
      value: counts.activeAmbassadors,
      note: t('Awaiting review', 'بانتظار المراجعة') + ' · ' + num(counts.pendingAmbassadors),
      enabled: settings.ambassadorsEnabled,
    },
    {
      id: 'founders',
      title: t('Founder places used', 'مقاعد المؤسسين المستخدمة'),
      value: founderCount,
      note: t('Limit', 'الحد الأقصى') + ' · ' + num(settings.founderLimit),
      enabled: settings.foundersEnabled,
    },
    {
      id: 'referrals',
      title: t('Qualified referrals', 'الإحالات المؤهلة'),
      value: counts.qualifiedReferrals,
      enabled: settings.referralsEnabled,
    },
    {
      id: 'rewards',
      title: t('Pending rewards', 'مكافآت تنتظر الاعتماد'),
      value: counts.pendingRewards,
    },
  ] as const;
  return (
    <div className="ar-status-grid">
      {cards.map((card) => {
        const Icon = icons[card.id];
        return (
          <Link
            key={card.id}
            className="ar-status-cell pg-stat"
            to={'/admin/programs?tab=' + card.id + (card.id === 'rewards' ? '&status=PENDING' : '')}
          >
            <span className="ar-muted">
              <Icon aria-hidden size={17} />
              {card.title}
            </span>
            <strong>{num(card.value)}</strong>
            {'enabled' in card && (
              <span className={card.enabled ? 'ar-badge ar-badge-success' : 'ar-badge'}>
                {card.enabled ? t('On', 'مفعّل') : t('Off', 'متوقف')}
              </span>
            )}
            {'note' in card && <small className="ar-muted">{card.note}</small>}
          </Link>
        );
      })}
    </div>
  );
}
