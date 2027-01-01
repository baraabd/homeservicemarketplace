import type { ActivitySection, ActivityUser } from '@homeservicemarketplace/contracts';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { LockKeyhole, Scale } from 'lucide-react';
import { roleLabel } from '../admin-directory/user-role-copy';
import type { Selection } from '../admin-directory/components/AccountsTable';
import { requestStatus } from '../admin-provider-review/api';
import { useActivityUser } from './activity-api';
import { useActivityNavigation, type ProfileTab } from './navigation';
import { areaLabel } from './activity-labels';
import { Avatar, BackLink, Stamp, Status } from './primitives';
import { useDetail } from './detail/detail-data';
import { DisplayCode, Facts, Failed, Panel, Pending } from './detail/DetailPrimitives';

type Props = {
  userId: string;
  onOpen: (selection: Selection) => void;
  children: (section: ActivitySection, tab: ProfileTab) => ReactNode;
};

function AccountRoles({ user }: { user: ActivityUser }) {
  const { ar } = useDetail();
  const customer = user.roles.some((role) => ['customer', 'seeker'].includes(role));
  const provider = user.roles.includes('provider');
  const label =
    customer && provider
      ? ar
        ? 'عميل ومهني'
        : 'Customer and provider'
      : roleLabel(provider ? 'provider' : 'customer', ar);
  const marketplace =
    provider && user.providerId ? (
      <Link
        className={customer ? 'pill teal' : 'pill violet'}
        title={ar ? 'ملف المهني' : 'Provider profile'}
        to={'/admin/providers/' + encodeURIComponent(user.providerId)}
      >
        {label}
      </Link>
    ) : (
      <span className={provider ? 'pill violet' : 'pill blue'}>{label}</span>
    );
  return (
    <>
      {(customer || provider) && marketplace}
      {user.roles
        .filter((role) => !['provider', 'seeker', 'customer'].includes(role))
        .map((role) => (
          <span key={role} className="pill gray">
            {roleLabel(role, ar, user.isPrimaryAdmin)}
          </span>
        ))}
    </>
  );
}

export function ActivityProfile(props: Props) {
  const source = useActivityUser(props.userId);
  return (
    <>
      <BackLink />
      {source.isError ||
      (source.isSuccess &&
        source.data.id !== props.userId &&
        source.data.publicCode !== props.userId) ? (
        <Failed forbidden={requestStatus(source.error) === 403} retry={source.refetch} />
      ) : !source.isSuccess ? (
        <Pending />
      ) : (
        <ProfileContent user={source.data} {...props} />
      )}
    </>
  );
}

function ProfileContent({ user, onOpen, children }: Props & { user: ActivityUser }) {
  const { ar, lang, summary } = useDetail();
  const nav = useActivityNavigation();
  const active = nav.profileTab ?? (user.providerId && !user.counts.requests ? 'bids' : 'requests');
  const tabs: ProfileTab[] = ['requests', 'drafts', 'bids', 'accepted', 'chats'];
  if (summary.canReadCases && user.counts.cases !== null) tabs.push('cases');
  const name = user.name || (ar ? 'حساب بلا اسم' : 'Unnamed account');
  const contact = (
    <>
      <bdi className="code" dir="ltr">
        {user.email ?? '—'}
      </bdi>
      {' · '}
      <bdi className="code" dir="ltr">
        {user.phoneNumber ?? '—'}
      </bdi>
    </>
  );
  const rolesAction = ar ? 'الأمان والأدوار' : 'Security and roles';
  return (
    <>
      <Panel>
        <div className="pad between wrap">
          <div className="profilehead">
            <button
              type="button"
              aria-label={rolesAction}
              title={rolesAction}
              aria-haspopup="dialog"
              onClick={(event) =>
                onOpen({ userId: user.id, focusRoles: false, trigger: event.currentTarget })
              }
            >
              <Avatar name={name} size="lg" />
            </button>
            <div>
              <div className="flex wrap">
                <h1>
                  <bdi>{name}</bdi>
                </h1>
                <Status value={user.status} />
                <AccountRoles user={user} />
              </div>
              <div className="flex wrap muted">
                <DisplayCode item={user} />
                {user.city && (
                  <>
                    {' '}
                    · <bdi>{user.city}</bdi>
                  </>
                )}
                {user.providerCode && (
                  <>
                    {' '}
                    ·{' '}
                    <bdi className="code" dir="ltr">
                      {user.providerCode}
                    </bdi>
                  </>
                )}
              </div>
            </div>
          </div>
          {tabs.includes('cases') && !!user.counts.cases && (
            <button
              className="btn alertbtn"
              type="button"
              onClick={() => nav.selectProfileTab('cases')}
            >
              <Scale aria-hidden size={18} />
              {ar ? 'مراجعة النزاعات' : 'Review disputes'}
            </button>
          )}
        </div>
        <Facts
          variant="profilefacts"
          items={[
            [ar ? 'بيانات الاتصال' : 'Contact details', contact],
            [ar ? 'تاريخ الانضمام' : 'Joined', <Stamp value={user.createdAt} time={false} full />],
            [ar ? 'آخر نشاط' : 'Last active', <Stamp value={user.lastActiveAt} />],
          ]}
        />
      </Panel>
      <Panel>
        <nav className="tabs" aria-label={ar ? 'نشاط الحساب' : 'Account activity'}>
          {tabs.map((tab) => (
            <button
              type="button"
              className={tab === active ? 'btn on' : 'btn'}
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
                  : tab === 'requests'
                    ? ar
                      ? 'الطلبات المنشورة'
                      : 'Published requests'
                    : areaLabel[tab][lang]}
              <span>{user.counts[tab]?.toLocaleString('en-US')}</span>
            </button>
          ))}
        </nav>
        {active === 'drafts' && (
          <div className="banner">
            <LockKeyhole size={19} aria-hidden />
            <span>
              {ar
                ? 'يشمل هذا القسم المسودات المحفوظة والتي بانتظار النشر. يتطلب فتح النص سببًا مسجّلًا.'
                : 'Saved drafts and requests awaiting publication. Opening their content requires a recorded reason.'}
            </span>
          </div>
        )}
        {tabs.includes(active) ? (
          children(active === 'accepted' ? 'bids' : active, active)
        ) : (
          <Failed forbidden />
        )}
      </Panel>
    </>
  );
}
