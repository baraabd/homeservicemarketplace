import { Link } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import { AdminDisputeInbox } from '../disputes/workspace/AdminDisputeInbox';
import { WorkspacePanel } from '../disputes/workspace/WorkspacePanel';

export default function StaffDisputes({ caseId }: { caseId?: string }) {
  const ar = useLang().lang === 'ar';
  return caseId ? (
    <div className="st-stack">
      <Link to="/staff/disputes" className="st-btn">
        {ar ? 'العودة إلى النزاعات' : 'Back to disputes'}
      </Link>
      <WorkspacePanel caseId={caseId} key={caseId} admin />
    </div>
  ) : (
    <AdminDisputeInbox staff />
  );
}
