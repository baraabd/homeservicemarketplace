import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type { ActivitySection } from '@homeservicemarketplace/contracts';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { BriefcaseBusiness, ShieldCheck } from 'lucide-react';
import { roleLabel } from '../admin-directory/user-role-copy';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import type { Selection } from '../admin-directory/components/AccountsTable';
import {
  StatusBadge,
  ReviewBadge,
  ReviewBanner,
} from '../admin-provider-review/components/ReviewPrimitives';
import { useActivityUser } from './activity-api';
import { useActivityNavigation, type ProfileTab } from './navigation';
import { areaLabel } from './activity-labels';
import { useDetail } from './detail/detail-data';
import { Pending, Stamp } from './detail/DetailPrimitives';

type Props = {
  userId: string;
  onOpen: (selection: Selection) => void;
  children: (section: ActivitySection, tab: ProfileTab) => ReactNode;
};

export function ActivityProfile({ userId, onOpen, children }: Props) {
  const { ar, lang, summary } = useDetail();
  const nav = useActivityNavigation();
  const source = useActivityUser(userId);
  if (source.isError || (source.isSuccess && source.data.id !== userId))
    return <DirectoryError isAr={ar} onRetry={() => void source.refetch()} error={source.error} />;
  if (!source.isSuccess) return <Pending />;
  const user = source.data;
  const active = nav.profileTab ?? (user.providerId && !user.counts.requests ? 'bids' : 'requests');
  const tabs: ProfileTab[] = ['requests', 'drafts', 'bids', 'accepted', 'chats'];
  if (summary.canReadCases && user.counts.cases !== null) tabs.push('cases');
  const name = user.name || (ar ? 'حساب بلا اسم' : 'Unnamed account');
  return (
    <>
      <section className="ar-card ar-stack">
        <div className="activity-profile">
          <div className="ar-person">
            <span className="ar-avatar" aria-hidden>
              {name
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p.charAt(0))
                .join(' ')}
            </span>
            <div>
              <h2 className="ar-title">
                <bdi>{name}</bdi>
              </h2>
              <div className="flex flex-wrap gap-1">
                <StatusBadge value={user.status} lang={lang} />
                {user.roles.map((role) => (
                  <ReviewBadge key={role} tone="info">
                    {roleLabel(role, ar, user.isPrimaryAdmin)}
                  </ReviewBadge>
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="ar-button"
              type="button"
              aria-haspopup="dialog"
              onClick={(e) => onOpen({ userId, focusRoles: false, trigger: e.currentTarget })}
            >
              <ShieldCheck aria-hidden size={17} />
              {ar ? 'الأمان والأدوار' : 'Security and roles'}
            </button>
            {user.providerId && (
              <Link
                className="ar-button"
                to={'/admin/providers/' + encodeURIComponent(user.providerId)}
              >
                <BriefcaseBusiness aria-hidden size={17} />
                {ar ? 'ملف المهني' : 'Provider profile'}
              </Link>
            )}
          </div>
        </div>
        <dl className="activity-facts">
          <div>
            <dt>{ar ? 'الحساب' : 'Account'}</dt>
            <dd>
              <bdi dir="ltr">
                {isValidEntityCode(user.publicCode, 'user') ? user.publicCode : '—'}
              </bdi>
              {user.city && (
                <p>
                  <bdi>{user.city}</bdi>
                </p>
              )}
            </dd>
          </div>
          <div>
            <dt>{ar ? 'التواصل' : 'Contact'}</dt>
            <dd>
              <bdi dir="ltr">{user.email ?? '—'}</bdi>
              <p>
                <bdi dir="ltr">{user.phoneNumber ?? '—'}</bdi>
              </p>
            </dd>
          </div>
          <div>
            <dt>{ar ? 'تاريخ الانضمام' : 'Joined'}</dt>
            <dd>
              <Stamp date={user.createdAt} />
            </dd>
          </div>
          <div>
            <dt>{ar ? 'آخر نشاط' : 'Last active'}</dt>
            <dd>{user.lastActiveAt ? <Stamp date={user.lastActiveAt} /> : '—'}</dd>
          </div>
        </dl>
      </section>
      <nav className="activity-tabs" aria-label={ar ? 'نشاط الحساب' : 'Account activity'}>
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab}
            aria-current={tab === active ? 'page' : undefined}
            onClick={() => nav.selectProfileTab(tab)}
          >
            {tab === 'accepted'
              ? ar
                ? 'العروض المقبولة'
                : 'Accepted bids'
              : tab === 'bids'
                ? ar
                  ? 'العروض المقدمة'
                  : 'Submitted bids'
                : areaLabel[tab][lang]}
            <span>{user.counts[tab]?.toLocaleString(lang)}</span>
          </button>
        ))}
      </nav>
      {tabs.includes(active) ? (
        children(active === 'accepted' ? 'bids' : active, active)
      ) : (
        <ReviewBanner role="alert" tone="warning">
          {ar
            ? 'لا يتوفر هذا القسم لصلاحياتك الحالية.'
            : 'This section is unavailable with your permissions.'}
        </ReviewBanner>
      )}
    </>
  );
}
