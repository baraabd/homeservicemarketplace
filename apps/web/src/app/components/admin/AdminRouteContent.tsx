import { lazy } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { Headset, Scale } from 'lucide-react';
import { AdminProviderCenter } from '../../features/admin-directory/AdminProviderCenter';
import { AdminSectionNav } from './AdminSectionNav';
import { VerificationPolicyPanel } from '../../features/admin-verification/components/VerificationPolicyPanel';
import { AdminDisputeInbox } from '../../features/disputes/workspace/AdminDisputeInbox';
import { WorkspacePanel } from '../../features/disputes/workspace/WorkspacePanel';
import { WorkDashboard, type DeskContext } from '../../features/admin-approvals/WorkDashboard';
import { AuditLogsSection } from './AuditLogsSection';
import { directoryReturn, type AdminRoute } from './admin-routes';
import { useAuth } from '../../../lib/auth-provider';

// Load each operational area only when selected.
const UsersSection = lazy(() =>
  import('../../features/admin-directory/components/UsersSection').then((module) => ({
    default: module.UsersSection,
  })),
);
const Team = lazy(() => import('../../features/staff/Team'));
const MarketplaceRecord = lazy(() => import('./MarketplaceRecord'));
const Catalog = lazy(() => import('./Catalog'));
const SupportSection = lazy(() =>
  import('./SupportSection').then((module) => ({ default: module.SupportSection })),
);
const SettingsSection = lazy(() =>
  import('./SettingsSection').then((module) => ({ default: module.SettingsSection })),
);
const TechnicalMonitor = lazy(() =>
  import('../../features/technical-monitor/TechnicalMonitor').then((module) => ({
    default: module.TechnicalMonitor,
  })),
);
const ProgramsCenter = lazy(() => import('../../features/admin-programs/ProgramsCenter'));
const TrackingCenter = lazy(() => import('../../features/admin-tracking/TrackingCenter'));
const RealtimeDashboard = lazy(() => import('../../features/technical-monitor/RealtimeDashboard'));
const TechnicalAccounts = lazy(() =>
  import('../../features/technical-monitor/TechnicalAccounts').then((module) => ({
    default: module.TechnicalAccounts,
  })),
);
const AdminProviderReviewWorkspace = lazy(() =>
  import('../../features/admin-provider-review/components/AdminProviderReviewWorkspace').then(
    (module) => ({ default: module.AdminProviderReviewWorkspace }),
  ),
);
// The sidebar only needs the pending count. Fetch the reports alongside
// the purchase queue when the administrator actually opens Finance.
const FinancialsSection = lazy(() =>
  import('./FinancialsSection').then((module) => ({ default: module.FinancialsSection })),
);
const AdminPlanBuilderScreen = lazy(() =>
  import('../../features/annual-plans/AdminPlanBuilderScreen').then((module) => ({
    default: module.AdminPlanBuilderScreen,
  })),
);
const ManualReviewScreen = lazy(() =>
  import('../../features/manual-payments/ManualReviewScreen').then((module) => ({
    default: module.ManualReviewScreen,
  })),
);

function AdminTechnicalContent({
  incidentId,
  realtime = false,
}: {
  incidentId?: string;
  realtime?: boolean;
}) {
  const { lang } = useLang();
  const { user } = useAuth();
  if (!user?.roles.includes('technical'))
    return (
      <section className="ar-card ar-stack" role="alert">
        <h2 className="ar-heading">
          {lang === 'ar' ? 'غير مصرح لك بالدخول' : 'Access not authorized'}
        </h2>
        <p>
          {lang === 'ar'
            ? 'يلزم الدور التقني لفتح هذه الصفحة. دور الأدمن وحده لا يمنح هذه الصلاحية.'
            : 'A technical role is required to open this page. An administrator role alone does not grant this access.'}
        </p>
        <Link className="ar-button" to="/admin">
          {lang === 'ar' ? 'العودة إلى لوحة الإدارة' : 'Back to dashboard'}
        </Link>
      </section>
    );
  return (
    <AsyncBoundary>
      {realtime ? <RealtimeDashboard /> : <TechnicalMonitor incidentId={incidentId} admin />}
    </AsyncBoundary>
  );
}

export function AdminRouteContent({ route, desk }: { route: AdminRoute; desk?: DeskContext }) {
  const { lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  if (route.kind === 'marketplace')
    return (
      <AsyncBoundary>
        <MarketplaceRecord route={route} />
      </AsyncBoundary>
    );
  if (route.kind === 'technicalAccounts')
    return (
      <div className="ar-stack">
        <Link className="ar-button" to="/admin/settings">
          {lang === 'ar' ? 'العودة إلى الإعدادات' : 'Back to settings'}
        </Link>
        <AsyncBoundary>
          <TechnicalAccounts />
        </AsyncBoundary>
      </div>
    );
  if (route.kind === 'technicalIncident')
    return <AdminTechnicalContent incidentId={route.incidentId} />;
  if (route.kind === 'workAreaChanges') return <AdminProviderCenter section="work-area-changes" />;
  if (route.kind === 'manualPayments' || route.kind === 'manualPayment') {
    return (
      <AsyncBoundary>
        <ManualReviewScreen
          key={route.kind === 'manualPayment' ? route.paymentIntentId : 'queue'}
          paymentIntentId={route.kind === 'manualPayment' ? route.paymentIntentId : undefined}
        />
      </AsyncBoundary>
    );
  }
  if (route.kind === 'legacy') {
    return <Navigate to={`/admin/reviews${location.search}`} state={location.state} replace />;
  }
  if (route.kind === 'dispute')
    return (
      <div className="ar-stack">
        <Link className="ar-button" to="/admin/disputes">
          {lang === 'ar' ? 'العودة إلى النزاعات' : 'Back to disputes'}
        </Link>
        <WorkspacePanel key={route.caseId} caseId={route.caseId} admin />
      </div>
    );
  if (route.kind === 'provider') {
    return (
      <AsyncBoundary>
        <AdminProviderReviewWorkspace
          providerProfileId={route.providerProfileId}
          onBack={() => navigate(directoryReturn(location.search), { state: location.state })}
        />
      </AsyncBoundary>
    );
  }
  if (route.kind === 'policies') {
    return (
      <div className="admin-review ar-stack">
        <div>
          <Link className="ar-button" to="/admin/settings">
            {lang === 'ar' ? 'العودة إلى الإعدادات' : 'Back to settings'}
          </Link>
        </div>
        <VerificationPolicyPanel />
      </div>
    );
  }
  if (route.kind === 'notFound') {
    return (
      <div className="admin-review ar-stack">
        <p role="status">{lang === 'ar' ? 'الصفحة غير موجودة.' : 'Page not found.'}</p>
        <div>
          <Link to="/admin" className="ar-button">
            {lang === 'ar' ? 'لوحة التحكم' : 'Dashboard'}
          </Link>
        </div>
      </div>
    );
  }
  switch (route.section) {
    case 'dashboard':
      return new URLSearchParams(location.search).get('focus') === 'support' ? (
        <Navigate to="/admin/support" replace />
      ) : (
        <WorkDashboard desk={desk} />
      );
    case 'catalog':
      return <Catalog />;
    case 'team':
      return (
        <AsyncBoundary>
          <Team />
        </AsyncBoundary>
      );
    case 'users':
      return (
        <AsyncBoundary>
          <UsersSection lang={lang} />
        </AsyncBoundary>
      );
    case 'providers':
    case 'reviews':
    case 'identity-cases':
      return <AdminProviderCenter section={route.section} />;
    case 'financials':
      return (
        <div className="ar-stack">
          <AsyncBoundary>
            <AdminPlanBuilderScreen initialPanel="payments" />
          </AsyncBoundary>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link className="ar-button" to="/admin/financial-operations">
              {lang === 'ar' ? 'عمليات مدفوعات الاشتراكات' : 'Subscription payment operations'}
            </Link>
            <Link className="ar-button" to="/admin/manual-payments">
              {lang === 'ar' ? 'مراجعة الدفعات اليدوية' : 'Review manual payments'}
            </Link>
          </div>
          <AsyncBoundary>
            <FinancialsSection lang={lang} />
          </AsyncBoundary>
        </div>
      );
    case 'disputes':
    case 'support':
      return (
        <div className="ar-stack">
          <AdminSectionNav
            label={lang === 'ar' ? 'قنوات الدعم' : 'Support areas'}
            activeId={route.section}
            items={[
              {
                id: 'support',
                to: '/admin/support',
                label: lang === 'ar' ? 'تذاكر الدعم' : 'Support tickets',
                icon: Headset,
              },
              {
                id: 'disputes',
                to: '/admin/disputes',
                label: lang === 'ar' ? 'النزاعات' : 'Disputes',
                icon: Scale,
              },
            ]}
          />
          <AsyncBoundary>
            {route.section === 'disputes' ? (
              <AdminDisputeInbox />
            ) : (
              <SupportSection key={location.search} lang={lang} initialSearch={location.search} />
            )}
          </AsyncBoundary>
        </div>
      );
    case 'technical-errors':
      return <AdminTechnicalContent />;
    case 'programs':
      return (
        <AsyncBoundary>
          <ProgramsCenter />
        </AsyncBoundary>
      );
    case 'tracking':
      return (
        <AsyncBoundary>
          <TrackingCenter />
        </AsyncBoundary>
      );
    case 'realtime':
      return <AdminTechnicalContent realtime />;
    case 'settings':
      return (
        <AsyncBoundary>
          <SettingsSection lang={lang} />
        </AsyncBoundary>
      );
    case 'audit':
      return <AuditLogsSection lang={lang} />;
  }
}
