import { useQuery } from '@tanstack/react-query';
import type { MyPrograms, ProgramBenefit } from '@homeservicemarketplace/contracts';
import { ArrowLeft, Gift, RotateCw, TicketCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import {
  ProviderButton,
  ProviderCard,
  ProviderContainer,
  ProviderSkeleton,
  ProviderStatusBadge,
} from '../provider-ui';
import { Ambassador } from './Ambassador';
import { FounderBadge } from './FounderBadge';
import { duration, myPrograms, rewardPlan } from './programs';
import { ShareInvitation } from './ShareInvitation';

function Invitations({ data, ar }: { data: MyPrograms; ar: boolean }) {
  const { settings, referrals, founder, code } = data;
  return (
    <ProviderCard className="overflow-hidden">
      <div className="space-y-5 bg-linear-to-br from-pv-hero-from to-pv-hero-to p-4 text-pv-hero-fg md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-bold">
            <TicketCheck size={22} aria-hidden />
            {ar ? 'دعواتي' : 'My referrals'}
          </h2>
          {founder && <FounderBadge ar={ar} />}
        </div>
        <dl className="grid grid-cols-3 gap-3 text-center">
          {[
            [ar ? 'مؤهلة' : 'Qualified', referrals.qualified],
            [ar ? 'قيد الانتظار' : 'Pending', referrals.pending],
            [ar ? 'مرفوضة' : 'Declined', referrals.rejected],
          ].map(([label, count]) => (
            <div className="flex min-w-0 flex-col-reverse justify-end" key={label}>
              <dt className="text-pv-label">{label}</dt>
              <dd className="text-3xl font-bold tabular-nums">{count}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="space-y-3 p-4 text-pv-body leading-relaxed md:p-6">
        {!data.eligible ? (
          <p>
            {ar
              ? 'تتطلب المشاركة ملفًا مهنيًا معتمدًا ومؤهلًا في سوريا.'
              : 'An approved, eligible professional profile in Syria is required.'}
          </p>
        ) : !settings.referralsEnabled || !code ? (
          <p>{ar ? 'الدعوات غير متاحة حاليًا.' : 'Invitations are currently unavailable.'}</p>
        ) : (
          <>
            <p className="text-base font-bold">
              {ar
                ? `ادعُ زميلًا واكسب ${duration(settings.referralDays, ar)} في باقة ${rewardPlan(settings.planCode, ar)}`
                : `Invite a colleague and earn ${duration(settings.referralDays, ar)} on the ${rewardPlan(settings.planCode, ar)} plan`}
            </p>
            <p className="text-pv-muted">
              {ar
                ? 'يجب أن يقبل المهني الجديد الدعوة خلال أول سبعة أيام وقبل اعتماده ويُتم أول حجز مؤهل مع عميل مستقل. تخضع المكافآت للمراجعة.'
                : 'A new professional must accept within seven days of signup before approval and complete a first eligible booking with an independent customer. Rewards are reviewed.'}
            </p>
            {settings.milestoneDays > 0 && (
              <p className="font-semibold text-pv-accent">
                {ar
                  ? `لكل ${settings.milestoneCount} إحالات مؤهلة، تحصل على ${duration(settings.milestoneDays, ar)} كمكافأة إضافية.`
                  : `Earn ${duration(settings.milestoneDays, ar)} in bonus time for every ${settings.milestoneCount} qualified referrals.`}
              </p>
            )}
            <ShareInvitation key={code} code={code} ar={ar} />
          </>
        )}
        {data.referred && (
          <p className="text-pv-muted">{ar ? 'انضممت عبر دعوة.' : 'You joined by invitation.'}</p>
        )}
      </div>
    </ProviderCard>
  );
}

function History({ rewards, ar }: { rewards: ProgramBenefit[]; ar: boolean }) {
  const kinds = {
    FOUNDER: ar ? 'المهني المؤسس' : 'Founder offer',
    REFERRAL: ar ? 'إحالة مؤهلة' : 'Qualified referral',
    MILESTONE: ar ? 'مكافأة عدد الإحالات' : 'Referral milestone',
    AMBASSADOR: ar ? 'مكافأة السفير' : 'Ambassador bonus',
  };
  const labels = {
    PENDING: ar ? 'قيد المراجعة' : 'In review',
    GRANTED: ar ? 'مُنحت' : 'Granted',
    REVOKED: ar ? 'أُلغيت' : 'Revoked',
  };
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(ar ? 'ar-SY' : 'en-GB', { dateStyle: 'medium' });
  return (
    <section className="space-y-3 rounded-pv-card border border-pv-border bg-pv-surface p-4 md:p-5">
      <h2 className="flex items-center gap-2 font-bold">
        <Gift className="text-pv-accent" size={20} aria-hidden />{' '}
        {ar ? 'سجل المكافآت' : 'Reward history'}
      </h2>
      {!rewards.length ? (
        <p className="text-pv-body text-pv-muted">
          {ar ? 'ستظهر مكافآتك ومددها هنا.' : 'Your rewards and benefit dates will appear here.'}
        </p>
      ) : (
        <ul className="divide-y divide-pv-border">
          {rewards.map((reward) => (
            <li key={reward.id} className="space-y-2 py-3 text-pv-body">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">{kinds[reward.kind]}</h3>
                <ProviderStatusBadge
                  tone={
                    reward.status === 'GRANTED'
                      ? 'done'
                      : reward.status === 'PENDING'
                        ? 'waiting'
                        : 'blocked'
                  }
                  label={labels[reward.status]}
                />
              </div>
              <p>
                {rewardPlan(reward.planCode, ar)} · {duration(reward.days, ar)}
              </p>
              <p className="text-pv-label text-pv-muted">
                {reward.status === 'GRANTED' && reward.startsAt && reward.endsAt ? (
                  <>
                    {date(reward.startsAt)} {ar ? 'حتى' : 'to'} {date(reward.endsAt)}
                  </>
                ) : (
                  <>
                    {ar ? 'تاريخ التسجيل' : 'Recorded'} {date(reward.createdAt)}
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Rewards({ userId }: { userId: string }) {
  const ar = useLang().lang === 'ar';
  const query = useQuery(myPrograms(userId));
  return (
    <main className="absolute inset-0 overflow-y-auto bg-pv-bg pb-8 text-pv-text [overflow-wrap:anywhere]">
      <ProviderContainer width="app" className="space-y-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            className="inline-flex min-h-11 items-center gap-2 rounded-lg font-bold text-pv-accent focus-visible:outline-2 focus-visible:outline-pv-accent"
            to="/provider/profile"
          >
            <ArrowLeft size={18} className="rtl:rotate-180" aria-hidden />
            {ar ? 'الملف الشخصي' : 'Profile'}
          </Link>
          <ProviderButton
            tone="ghost"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RotateCw aria-hidden size={16} />
            {ar ? 'تحديث' : 'Refresh'}
          </ProviderButton>
        </div>
        <h1 className="text-pv-display font-bold">
          {ar ? 'الدعوات والمكافآت' : 'Invitations and rewards'}
        </h1>
        {(query.isPaused || query.isError) && (
          <ProviderCard role="alert" className="p-5">
            {ar
              ? 'تعذّر تحميل المكافآت. تحقّق من الاتصال ثم اضغط على تحديث.'
              : 'Unable to load rewards. Check your connection and select Refresh.'}
          </ProviderCard>
        )}
        {query.isPending && !query.isPaused && (
          <div role="status" aria-label={ar ? 'جارٍ التحميل' : 'Loading'}>
            <ProviderSkeleton rows={5} />
          </div>
        )}
        {query.data && (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-4">
              <Invitations data={query.data} ar={ar} />
              <Ambassador data={query.data} ar={ar} />
            </div>
            <History rewards={query.data.rewards} ar={ar} />
          </div>
        )}
      </ProviderContainer>
    </main>
  );
}
