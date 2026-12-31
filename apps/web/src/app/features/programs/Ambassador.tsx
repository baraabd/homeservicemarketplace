import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { MapPin, UsersRound } from 'lucide-react';
import { SYRIAN_GOVERNORATES, type MyPrograms } from '@homeservicemarketplace/contracts';
import {
  ProviderButton,
  ProviderField,
  ProviderStatusBadge,
  ProviderTextInput,
} from '../provider-ui';
import { governorateLabel } from './governorates';
import { duration, submitProgram } from './programs';

function Apply({ ar }: { ar: boolean }) {
  const [governorate, setGovernorate] = useState('');
  const [area, setArea] = useState('');
  const [invalid, setInvalid] = useState(false);
  const client = useQueryClient();
  const apply = useMutation({
    mutationFn: () => submitProgram('ambassador', { governorate, area: area.trim() }),
    networkMode: 'always',
    retry: false,
    onSuccess: () => client.invalidateQueries({ queryKey: ['provider', 'programs'] }),
  });
  const denied =
    isAxiosError(apply.error) && [403, 409].includes(apply.error.response?.status ?? 0);
  if (apply.isSuccess)
    return (
      <p role="status">
        {ar ? 'استلمنا طلبك للمراجعة.' : 'Your application was submitted for review.'}
      </p>
    );
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (area.trim().length < 2) return setInvalid(true);
        if (!apply.isPending) apply.mutate();
      }}
    >
      <ProviderField label={ar ? 'المحافظة' : 'Governorate'}>
        {({ id }) => (
          <select
            id={id}
            required
            disabled={apply.isPending}
            className="min-h-12 w-full rounded-pv-control border border-pv-border-strong bg-pv-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-pv-accent"
            value={governorate}
            onChange={(event) => setGovernorate(event.target.value)}
          >
            <option value="">{ar ? 'اختر المحافظة' : 'Select governorate'}</option>
            {SYRIAN_GOVERNORATES.map((name) => (
              <option value={name} key={name}>
                {governorateLabel(name, ar)}
              </option>
            ))}
          </select>
        )}
      </ProviderField>
      <ProviderTextInput
        label={ar ? 'الحي أو البلدة' : 'Neighbourhood or town'}
        hint={
          ar
            ? 'اكتب اسم المنطقة فقط دون عنوانك أو رقم هاتفك.'
            : 'Enter an area name only. Omit your street address and phone number.'
        }
        required
        minLength={2}
        maxLength={80}
        disabled={apply.isPending}
        value={area}
        error={
          invalid
            ? ar
              ? 'أدخل اسمًا من حرفين على الأقل.'
              : 'Enter at least two characters.'
            : undefined
        }
        onChange={(event) => {
          setArea(event.target.value);
          setInvalid(false);
        }}
      />
      {apply.isError && (
        <p role="alert" className="text-pv-danger">
          {denied
            ? ar
              ? 'تعذّر تقديم الطلب. حدّث الصفحة للتحقق من حالة عضويتك.'
              : 'Application unavailable. Refresh to check your membership status.'
            : ar
              ? 'تعذّر إرسال الطلب. تحقّق من الاتصال وأعد المحاولة.'
              : 'Unable to submit. Check your connection and retry.'}
        </p>
      )}
      <ProviderButton type="submit" tone="secondary" disabled={apply.isPending}>
        {apply.isPending
          ? ar
            ? 'جارٍ التقديم…'
            : 'Submitting…'
          : ar
            ? 'تقديم طلب السفير'
            : 'Apply to be an ambassador'}
      </ProviderButton>
    </form>
  );
}

export function Ambassador({ data, ar }: { data: MyPrograms; ar: boolean }) {
  const { ambassador, settings, eligible } = data;
  const { ambassadorsEnabled, weeklyGoal, ambassadorDays, referralsEnabled } = settings;
  const status = ambassador?.status;
  const labels = {
    PENDING: ar ? 'الطلب قيد المراجعة' : 'Application in review',
    ACTIVE: ar ? 'سفير معتمد' : 'Approved ambassador',
    REJECTED: ar ? 'الطلب مرفوض' : 'Application declined',
    SUSPENDED: ar ? 'العضوية معلّقة' : 'Membership suspended',
  };
  return (
    <section className="space-y-3 rounded-pv-card border border-pv-border bg-pv-surface p-4 md:p-5">
      <h2 className="flex items-center gap-2 font-bold">
        <UsersRound aria-hidden className="text-pv-accent" size={20} />
        {ar ? 'سفراء بأمرك' : 'BAmrak ambassadors'}
      </h2>
      {ambassador && status && (
        <>
          <ProviderStatusBadge
            tone={status === 'ACTIVE' ? 'done' : status === 'PENDING' ? 'waiting' : 'blocked'}
            label={labels[status]}
          />
          <p className="flex flex-wrap items-center gap-1">
            <MapPin aria-hidden size={16} /> {governorateLabel(ambassador.governorate, ar)} ·{' '}
            <bdi>{ambassador.area}</bdi>
          </p>
        </>
      )}
      {!ambassadorsEnabled ? (
        <p>{ar ? 'برنامج السفراء متوقف حاليًا.' : 'The ambassador program is paused.'}</p>
      ) : (
        <>
          <p className="text-pv-body leading-relaxed text-pv-muted">
            {ar
              ? 'عرّف المهنيين في منطقتك بالمنصة وساعدهم على إعداد ملفاتهم.'
              : 'Introduce local professionals to BAmrak and help them set up their profiles.'}{' '}
            {referralsEnabled &&
              ambassadorDays > 0 &&
              (ar
                ? `يحصل السفير المعتمد على ${duration(ambassadorDays, ar)} كحافز إضافي لكل إحالة مؤهلة بعد المراجعة.`
                : `Approved ambassadors earn ${duration(ambassadorDays, ar)} in bonus time per qualifying referral after review.`)}
          </p>
          {ambassador?.status === 'ACTIVE' && weeklyGoal > 0 && (
            <label className="block space-y-2 text-sm font-bold">
              <span className="flex flex-wrap justify-between gap-2">
                {ar ? 'إحالات مؤهلة خلال آخر 7 أيام' : 'Qualified referrals in the last 7 days'}
                <bdi dir="ltr">
                  {ambassador.weeklyQualified} / {weeklyGoal}
                </bdi>
              </span>
              <progress
                max={weeklyGoal}
                value={Math.min(weeklyGoal, ambassador.weeklyQualified)}
                className="h-2 w-full accent-pv-accent"
              />
            </label>
          )}
          {eligible && !ambassador && <Apply ar={ar} />}
        </>
      )}
    </section>
  );
}
