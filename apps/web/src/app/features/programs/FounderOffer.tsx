import { useQuery } from '@tanstack/react-query';
import { ProviderCard } from '../provider-ui';
import { FounderBadge } from './FounderBadge';
import { duration, publicOffer, rewardPlan } from './programs';

export function FounderOffer({ ar }: { ar: boolean }) {
  const offer = useQuery(publicOffer);
  if (!offer.isSuccess || !offer.data?.settings?.foundersEnabled) return null;
  const { founderCount, settings } = offer.data;
  const { founderLimit, founderMonths, planCode } = settings;
  const remaining = founderLimit - founderCount;
  if (!(remaining > 0)) return null;
  return (
    <ProviderCard className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FounderBadge ar={ar} />
        <span className="text-pv-label text-pv-muted">
          {ar
            ? `متبقي ${remaining} من ${founderLimit}`
            : `${remaining} of ${founderLimit} places left`}
        </span>
      </div>
      <p className="font-bold">
        {ar
          ? `باقة ${rewardPlan(planCode, ar)} مجانًا لمدة ${duration(founderMonths, ar, 'month')}`
          : `${duration(founderMonths, ar, 'month')} free on the ${rewardPlan(planCode, ar)} plan`}
      </p>
      <p className="text-pv-body text-pv-muted">
        {ar
          ? 'تُمنح الشارة والباقة حسب أسبقية اعتماد الملفات المؤهلة في سوريا. التسجيل وحده لا يحجز مكانًا.'
          : 'Places go to the first eligible professionals approved in Syria. Signing up does not reserve a place.'}
      </p>
    </ProviderCard>
  );
}
