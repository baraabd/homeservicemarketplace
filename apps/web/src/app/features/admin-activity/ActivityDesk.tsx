import type {
  ActivitySection,
  ActivitySummary,
  ActivityQuery,
} from '@homeservicemarketplace/contracts';
import { lazy, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import {
  ChartNoAxesCombined,
  ClipboardList,
  FilePenLine,
  HandCoins,
  History,
  MessagesSquare,
  Scale,
  Undo2,
  UserPlus,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { AsyncBoundary } from '../../AsyncBoundary';
import { AdminSectionNav } from '../../components/admin/AdminSectionNav';
import type { Selection } from '../admin-directory/components/AccountsTable';
import { UserDetailDrawer } from '../admin-directory/components/UserDetailDrawer';
import { ReviewBanner } from '../admin-provider-review/components/ReviewPrimitives';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import { areaLabel } from './activity-labels';
import { activityScope, readLegacyFilters, type ActivitySearch } from './activity-filters';
import { areaPath, useActivityNavigation, type ActivityArea, type ProfileTab } from './navigation';
import { RequestLookupCard } from './lookup/RequestLookupCard';
import { ActivityFilters } from './ActivityFilters';
import { SavedSearches } from './SavedSearches';
import { ActivityInsights, Metrics, type DrillDown } from './ActivityInsights';
import { ActivityAudit } from './ActivityAudit';
import { ActivityRecords } from './ActivityRecords';
import { ActivityProfile } from './ActivityProfile';
import { DetailContext } from './detail/detail-data';
import './activity.css';
import './detail/detail.css';

const ActivityDetail = lazy(() =>
  import('./detail/ActivityDetail').then((module) => ({ default: module.ActivityDetail })),
);

const sections: [ActivityArea, LucideIcon][] = [
  ['users', UsersRound],
  ['requests', ClipboardList],
  ['drafts', FilePenLine],
  ['bids', HandCoins],
  ['chats', MessagesSquare],
  ['cases', Scale],
  ['analytics', ChartNoAxesCombined],
  ['audit', History],
];
type Props = { lang: ReviewLanguage; summary: ActivitySummary };

export default function ActivityDesk({ lang, summary }: Props) {
  const { user, isDegraded, logoutState } = useAuth();
  const { area, detail, userId, back, open } = useActivityNavigation();
  const navigate = useNavigate();
  const location = useLocation();
  const [filters, setFilters] = useState<Record<string, ActivityQuery>>(() => ({
    users: readLegacyFilters(location.search),
  }));
  const [saved, setSaved] = useState<ActivitySearch[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const ar = lang === 'ar';
  const nested = Boolean(detail || userId);
  const allows = (section: ActivityArea) =>
    section === 'cases' ? summary.canReadCases : section === 'audit' ? summary.canReadAudit : true;
  const items = sections
    .filter(([id]) => allows(id))
    .map(([id, icon]) => ({ id, icon, to: areaPath(id), label: areaLabel[id][lang] }));

  useEffect(() => {
    body.current?.focus({ preventScroll: true });
    body.current?.scrollIntoView?.({ block: 'start' });
  }, [area, detail?.id, detail?.kind, userId]);

  if (!user || isDegraded || logoutState === 'pending') return null;

  const update = (scope: string, next: ActivityQuery) =>
    setFilters((previous) => ({ ...previous, [scope]: next }));
  const drillDown: DrillDown = (section, values) => {
    update(section, values);
    if (area !== section) navigate(areaPath(section));
  };

  function directory(section: ActivitySection, tab?: ProfileTab) {
    const scope = activityScope(tab ?? section, userId);
    const current = filters[scope] ?? {};
    const apply = (value: ActivityQuery) => update(scope, value);
    const acceptedOnly = tab === 'accepted';
    const request = {
      ...current,
      ...(userId ? { userId } : {}),
      ...(acceptedOnly ? { activity: 'accepted' as const } : {}),
    };
    const restricted =
      (section === 'chats' && !summary.canReadMessages) ||
      (section === 'drafts' && !summary.canReadDrafts);
    return (
      <section className="ar-card ad-results" key={scope}>
        {section === 'requests' && !userId && (
          <RequestLookupCard lang={lang} onOpen={(code) => open('requests', code)} />
        )}
        <ActivityFilters
          key={JSON.stringify(current)}
          lang={lang}
          section={section}
          acceptedOnly={acceptedOnly}
          filters={current}
          apply={apply}
          summary={summary}
          saved={
            <SavedSearches
              scope={scope}
              lang={lang}
              filters={current}
              apply={apply}
              saved={saved}
              update={setSaved}
            />
          }
        />
        {restricted && (
          <ReviewBanner>
            {ar
              ? 'يتاح لك ملخّص السجل فقط. يتطلب الاطلاع على النص صلاحية إضافية.'
              : 'You can view record summaries. Opening private content requires a separate permission.'}
          </ReviewBanner>
        )}
        <ActivityRecords
          section={section}
          filters={request}
          apply={({ page }) => apply({ ...current, page })}
          onOpen={setSelection}
        />
      </section>
    );
  }
  function content() {
    if (!allows(area))
      return (
        <ReviewBanner role="alert" tone="warning">
          {ar
            ? 'ليس لديك صلاحية عرض هذه البيانات.'
            : 'You do not have permission to view this information.'}
        </ReviewBanner>
      );
    if (detail)
      return (
        <AsyncBoundary>
          <ActivityDetail {...detail} summary={summary} lang={lang} />
        </AsyncBoundary>
      );
    if (userId)
      return (
        <ActivityProfile userId={userId} onOpen={setSelection}>
          {directory}
        </ActivityProfile>
      );
    if (area === 'audit') return <ActivityAudit />;
    if (area === 'analytics')
      return (
        <ActivityInsights
          filters={filters.analytics ?? {}}
          apply={(value) => update('analytics', value)}
          drillDown={drillDown}
        />
      );
    return directory(area);
  }

  return (
    <DetailContext.Provider value={{ lang, summary, viewer: user.id }}>
      <section
        className="admin-review admin-directory ar-stack accounts activity-desk"
        lang={lang}
        dir={ar ? 'rtl' : 'ltr'}
      >
        <div ref={body} className="activity-anchor" tabIndex={-1}>
          {nested ? (
            <div className="activity-return">
              <button className="ar-button" onClick={back} type="button">
                <Undo2 aria-hidden size={18} />
                {ar ? 'رجوع' : 'Back'}
              </button>
              <Link to={areaPath(area)}>{areaLabel[area][lang]}</Link>
              {area !== 'users' && <Link to={areaPath('users')}>{areaLabel.users[lang]}</Link>}
            </div>
          ) : (
            <header className="ad-page-header">
              <div>
                <h2 className="ar-title">
                  {area === 'users'
                    ? ar
                      ? 'إدارة المستخدمين'
                      : 'User management'
                    : areaLabel[area][lang]}
                </h2>
                {area === 'users' && (
                  <p className="ar-muted">
                    {ar
                      ? 'اختر اسم المستخدم لمراجعة نشاطه، أو افتح الأدوار لإدارة الحساب.'
                      : 'Select a name to review activity, or open roles for account security.'}
                  </p>
                )}
                {area === 'audit' && (
                  <p className="ar-muted">
                    {ar
                      ? 'سجل مراجعة المحتوى المحمي دون نصوص الرسائل أو الملاحظات.'
                      : 'Protected record access, excluding message and note text.'}
                  </p>
                )}
              </div>
              {area === 'users' && isPrimaryAdmin(user) && (
                <Link className="ar-button" to="/admin/settings/technical-team">
                  <UserPlus aria-hidden size={18} />
                  {ar ? 'حسابات الفريق التقني' : 'Technical team accounts'}
                </Link>
              )}
            </header>
          )}
        </div>
        {!nested && (
          <>
            {area === 'users' && <Metrics data={summary} drillDown={drillDown} />}
            <AdminSectionNav
              activeId={area}
              label={ar ? 'أقسام نشاط المستخدمين' : 'User activity sections'}
              items={items}
            />
          </>
        )}
        {content()}
        {selection && (
          <UserDetailDrawer {...selection} lang={lang} onClose={() => setSelection(null)} />
        )}
      </section>
    </DetailContext.Provider>
  );
}
