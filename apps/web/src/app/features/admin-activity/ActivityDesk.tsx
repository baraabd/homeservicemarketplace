import type {
  ActivitySection,
  ActivitySummary,
  ActivityQuery,
} from '@homeservicemarketplace/contracts';
import { lazy, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';
import { ReviewShell } from './ReviewShell';
import { AsyncBoundary } from '../../AsyncBoundary';
import { BackLink, Modal } from './primitives';
import { RequestLookupCard } from './lookup/RequestLookupCard';
import type { Selection } from '../admin-directory/components/AccountsTable';
import { UserDetailDrawer } from '../admin-directory/components/UserDetailDrawer';
import { ReviewBanner } from '../admin-provider-review/components/ReviewPrimitives';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import { areaLabel } from './activity-labels';
import {
  withoutEmptyFilters,
  activityScope,
  readLegacyFilters,
  type ActivitySearch,
} from './activity-filters';
import { areaPath, useActivityNavigation, type ActivityArea, type ProfileTab } from './navigation';
import { ActivityFilters } from './ActivityFilters';
import { SavedSearches } from './SavedSearches';
import { ActivityInsights, Metrics, type DrillDown } from './ActivityInsights';
import { ActivityAudit } from './ActivityAudit';
import { ActivityRecords } from './ActivityRecords';
import { ActivityProfile } from './ActivityProfile';
import { DetailContext } from './detail/detail-data';
import './review.css';
import './activity.css';
import './detail/detail.css';

const ActivityDetail = lazy(() =>
  import('./detail/ActivityDetail').then((module) => ({ default: module.ActivityDetail })),
);

const explanations: Record<ActivitySection, [string, string]> = {
  users: [
    'تصفّح الحسابات وتتبّع طلبات العملاء وعروض المهنيين ومحادثاتهم.',
    'Follow customer requests, bids and conversations.',
  ],
  requests: [
    'راجع الطلبات المنشورة والمسودات وتتبّع كل عرض حتى الحجز.',
    'Review published requests and saved drafts, then follow bids to booking.',
  ],
  drafts: ['راجع المسودات المحفوظة فقط.', 'Review saved drafts.'],
  bids: [
    'قارن عروض المهنيين وتحقّق من العرض الذي اختاره العميل.',
    'Compare bids and check which bid the customer selected.',
  ],
  chats: [
    'راجع أطراف المحادثة وارتباطها بالطلب قبل فتح الرسائل.',
    'Check the participants and related request before opening messages.',
  ],
  cases: [
    'تتبّع الاتفاق الأصلي ومراسلات الطرفين وسجّل ملاحظات المراجعة.',
    'Review the agreement and the conversation, and record your findings.',
  ],
};
type Props = { lang: ReviewLanguage; summary: ActivitySummary };

export default function ActivityDesk({ lang, summary }: Props) {
  const { user, isDegraded, logoutState } = useAuth();
  const { area, detail, userId, open, stateForNext } = useActivityNavigation();
  const navigate = useNavigate();
  const location = useLocation();
  const [filters, setFilters] = useState<Record<string, ActivityQuery>>(() => ({
    users: readLegacyFilters(location.search),
  }));
  const [saved, setSaved] = useState<ActivitySearch[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [lookup, setLookup] = useState(false);
  const ar = lang === 'ar';

  const allows = (section: ActivityArea) =>
    section === 'cases' ? summary.canReadCases : section === 'audit' ? summary.canReadAudit : true;

  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open],[role="dialog"]')
      ) {
        event.preventDefault();
        setLookup(true);
      }
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
  if (!user || isDegraded || logoutState === 'pending') return null;

  const update = (scope: string, next: ActivityQuery) =>
    setFilters((previous) => ({ ...previous, [scope]: next }));
  const drillDown: DrillDown = (section, values) => {
    update(section, values);
    if (area !== section) navigate(areaPath(section), { state: stateForNext() });
    else document.querySelector<HTMLElement>('.review-desk input[type=search]')?.focus();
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

    const records = (
      <ActivityRecords
        key={scope}
        section={section}
        filters={request}
        compact={!!tab}
        apply={(value) =>
          apply(
            withoutEmptyFilters({
              ...value,
              userId: undefined,
              ...(acceptedOnly ? { activity: undefined } : {}),
            }),
          )
        }
        onOpen={setSelection}
      />
    );
    if (tab) return records;
    function searches(save = false) {
      return (
        <SavedSearches
          save={save}
          scope={section}
          saved={saved}
          update={setSaved}
          filters={current}
          apply={(scope, values) => {
            update(scope, values);
            if (scope !== area) navigate(areaPath(scope), { state: stateForNext() });
          }}
        />
      );
    }
    return (
      <>
        <div className="titlebar">
          <div>
            <h1>{areaLabel[section][lang]}</h1>
            <p>{explanations[section][ar ? 0 : 1]}</p>
          </div>
          <div className="flex actions">{searches()}</div>
        </div>
        {section === 'users' && <Metrics data={summary} drillDown={drillDown} />}
        <section className="panel directory" key={scope}>
          <ActivityFilters
            lang={lang}
            section={section}
            filters={current}
            apply={apply}
            summary={summary}
            saved={searches(true)}
            lookup={() => setLookup(true)}
          />
          {records}
        </section>
      </>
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
      <ReviewShell>
        {!detail && !userId && location.state?.fromActivity && <BackLink />}
        {content()}
        {lookup && (
          <Modal title={ar ? 'بحث برقم الطلب' : 'Look up request'} onClose={() => setLookup(false)}>
            <RequestLookupCard
              lang={lang}
              onOpen={(code) => {
                setLookup(false);
                open('requests', code);
              }}
            />
          </Modal>
        )}
      </ReviewShell>
      {selection && (
        <UserDetailDrawer {...selection} lang={lang} onClose={() => setSelection(null)} />
      )}
    </DetailContext.Provider>
  );
}
