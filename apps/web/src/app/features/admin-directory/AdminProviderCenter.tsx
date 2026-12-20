import { lazy } from 'react';
import { Activity, BriefcaseBusiness, ClipboardCheck, MapPin, ShieldCheck } from 'lucide-react';
import { useLocation } from 'react-router';
import { AdminSectionNav } from '../../components/admin/AdminSectionNav';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { ProviderDirectory } from './components/ProviderDirectory';

const IdentityCases = lazy(() =>
  import('../admin-verification/components/AdminIdentityCasesPage').then((module) => ({
    default: module.AdminIdentityCasesPage,
  })),
);
const WorkAreaChanges = lazy(() =>
  import('../provider-work-area/AdminWorkAreaChanges').then((module) => ({
    default: module.AdminWorkAreaChanges,
  })),
);

type ProviderSection = 'providers' | 'reviews' | 'identity-cases' | 'work-area-changes';

export function AdminProviderCenter({ section }: { section: ProviderSection }) {
  const { lang, dir } = useLang();
  const location = useLocation();
  const ar = lang === 'ar';
  const params = new URLSearchParams(location.search);
  const activity = section === 'providers' && params.get('view') === 'activity';
  const activeId = activity ? 'activity' : section;
  const title = ar ? 'إدارة المهنيين' : 'Provider management';

  // These two views share a query. Preserve its filters and cursor only between them.
  function directoryUrl(showActivity: boolean) {
    const next = new URLSearchParams(section === 'providers' ? params : undefined);
    if (showActivity) next.set('view', 'activity');
    else next.delete('view');
    return next.size ? `/admin/providers?${next.toString()}` : '/admin/providers';
  }

  return (
    <div className="ar-stack" dir={dir} lang={lang}>
      <AdminSectionNav
        activeId={activeId}
        label={title}
        items={[
          {
            id: 'providers',
            to: directoryUrl(false),
            state: section === 'providers' ? location.state : undefined,
            label: ar ? 'نظرة عامة' : 'Overview',
            icon: BriefcaseBusiness,
          },
          {
            id: 'reviews',
            to: '/admin/reviews',
            label: ar ? 'طلبات الانضمام' : 'Applications',
            icon: ClipboardCheck,
          },
          {
            id: 'identity-cases',
            to: '/admin/identity-cases',
            label: ar ? 'الهوية والتوثيق' : 'Identity checks',
            icon: ShieldCheck,
          },
          {
            id: 'work-area-changes',
            to: '/admin/work-area-changes',
            label: ar ? 'منطقة العمل' : 'Work areas',
            icon: MapPin,
          },
          {
            id: 'activity',
            to: directoryUrl(true),
            state: section === 'providers' ? location.state : undefined,
            label: ar ? 'نشاط المهني' : 'Provider activity',
            icon: Activity,
          },
        ]}
      />
      <AsyncBoundary key={section}>
        {section === 'identity-cases' ? (
          <IdentityCases />
        ) : section === 'work-area-changes' ? (
          <WorkAreaChanges />
        ) : (
          <ProviderDirectory reviewQueue={section === 'reviews'} activity={activity} />
        )}
      </AsyncBoundary>
    </div>
  );
}
