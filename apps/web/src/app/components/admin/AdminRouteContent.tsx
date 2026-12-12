import { lazy } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { UsersSection } from '../../features/admin-directory/components/UsersSection';
import { ProviderDirectory } from '../../features/admin-directory/components/ProviderDirectory';
import { AdminIdentityCasesPage } from '../../features/admin-verification/components/AdminIdentityCasesPage';
import { VerificationPolicyPanel } from '../../features/admin-verification/components/VerificationPolicyPanel';
import { AdminDisputeInbox } from '../../features/disputes/workspace/AdminDisputeInbox';
import { WorkspacePanel } from '../../features/disputes/workspace/WorkspacePanel';
import { ApprovalCenter } from '../../features/admin-approvals/ApprovalCenter';
import { FinancialsSection } from './FinancialsSection';
import { AuditLogsSection } from './AuditLogsSection';
import { SupportSection } from './SupportSection';
import { directoryReturn, type AdminRoute } from './admin-routes';

// R27 — the overview's charts pull recharts (about 500 KiB before
// minification). Every other admin section and the approval queue above the
// charts must not wait for, or download, that chunk. A failed load keeps the
// approval queue usable and offers a reload in place of the charts.
// Settings and contact enrollment are fetched when their route is opened.
const SettingsSection = lazy(() =>
  import('./SettingsSection').then((module) => ({ default: module.SettingsSection })),
);
const TechnicalMonitor = lazy(() =>
  import('../../features/technical-monitor/TechnicalMonitor').then((module) => ({
    default: module.TechnicalMonitor,
  })),
);
const AdminWorkAreaChanges = lazy(() =>
  import('../../features/provider-work-area/AdminWorkAreaChanges').then((module) => ({
    default: module.AdminWorkAreaChanges,
  })),
);
const AdminProviderReviewWorkspace = lazy(() =>
  import('../../features/admin-provider-review/components/AdminProviderReviewWorkspace').then(
    (module) => ({ default: module.AdminProviderReviewWorkspace }),
  ),
);
const DashboardOverview = lazy(() =>
  import('./DashboardOverview').then((module) => ({ default: module.DashboardOverview })),
);
const ManualReviewScreen = lazy(() =>
  import('../../features/manual-payments/ManualReviewScreen').then((module) => ({
    default: module.ManualReviewScreen,
  })),
);

export function AdminRouteContent({ route }: { route: AdminRoute }) {
  const { lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  if (route.kind === 'technicalIncident')
    return (
      <AsyncBoundary>
        <TechnicalMonitor incidentId={route.incidentId} admin />
      </AsyncBoundary>
    );
  if (route.kind === 'workAreaChanges')
    return (
      <AsyncBoundary>
        <AdminWorkAreaChanges />
      </AsyncBoundary>
    );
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
      return (
        <div className="ar-stack">
          <ApprovalCenter />
          <AsyncBoundary>
            <DashboardOverview lang={lang} />
          </AsyncBoundary>
        </div>
      );
    case 'users':
      return <UsersSection lang={lang} />;
    case 'providers':
      return <ProviderDirectory key="providers" />;
    case 'reviews':
      return <ProviderDirectory key="reviews" reviewQueue />;
    case 'identity-cases':
      return <AdminIdentityCasesPage />;
    case 'financials':
      return (
        <div className="ar-stack">
          <Link className="ar-button" to="/admin/financial-operations">
            {lang === 'ar' ? 'عمليات مدفوعات الاشتراكات' : 'Subscription payment operations'}
          </Link>
          <Link className="ar-button" to="/admin/manual-payments">
            {lang === 'ar' ? 'مراجعة الدفعات اليدوية' : 'Review manual payments'}
          </Link>
          <FinancialsSection lang={lang} />
        </div>
      );
    case 'disputes':
      return <AdminDisputeInbox />;
    case 'support':
      return <SupportSection lang={lang} />;
    case 'technical-errors':
      return (
        <AsyncBoundary>
          <TechnicalMonitor admin />
        </AsyncBoundary>
      );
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
