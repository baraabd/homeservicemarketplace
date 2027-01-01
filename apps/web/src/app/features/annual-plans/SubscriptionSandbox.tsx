import { useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { CheckCircle2, ChevronRight, Clock3, FlaskConical, Search, UserRound } from 'lucide-react';
import type {
  AnnualPlan,
  AnnualSandboxChange,
  AnnualSandboxProvider,
  AnnualSandboxView,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { annualKeys, changeSandbox, getSandbox, searchSandboxProviders } from './annual-plans.api';
import { codeLabel, dateLabel, describeError, planName } from './display';
import { SandboxEditor } from './SandboxEditor';
import './subscription-sandbox.css';

type Props = { adminId: string; plans: AnnualPlan[] };

function ProviderIdentity({ provider }: { provider: AnnualSandboxProvider }) {
  return (
    <span className="ap-name">
      <span className="sb-avatar">
        <UserRound aria-hidden size={19} />
      </span>
      <span>
        <strong>
          <bdi>{provider.displayName}</bdi>
        </strong>
        {provider.city && (
          <>
            {' '}
            · <bdi>{provider.city}</bdi>
          </>
        )}
        <span className="sb-id ap-hint">
          <bdi dir="ltr">{provider.publicCode ?? provider.id}</bdi>
        </span>
      </span>
    </span>
  );
}

function ProviderSearch({ adminId, select }: { adminId: string; select: (id: string) => void }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [input, setInput] = useState('');
  const [term, setTerm] = useState('');
  const valid = input.trim().length >= 2 && input.trim().length <= 80;
  const results = useQuery({
    queryKey: [...annualKeys.sandbox(adminId), 'search', term],
    queryFn: ({ signal }) => searchSandboxProviders(term, signal),
    enabled: !!term,
    retry: false,
    gcTime: 0,
  });
  return (
    <section className="ap-card ap-stack">
      <form
        className="sb-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || results.isFetching) return;
          if (term === input.trim()) void results.refetch();
          else setTerm(input.trim());
        }}
      >
        <label>
          {ar ? 'ابحث عن مهني بالاسم أو المعرّف' : 'Find a provider by name or ID'}
          <input
            type="search"
            dir="auto"
            minLength={2}
            maxLength={80}
            required
            placeholder={ar ? 'مثال: MeBot' : 'e.g. MeBot'}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setTerm('');
            }}
          />
        </label>
        <button
          className="ap-button ap-primary"
          type="submit"
          disabled={!valid || results.isFetching}
        >
          <Search size={16} aria-hidden />
          {ar ? 'بحث' : 'Search'}
        </button>
      </form>
      {!term ? (
        <p className="ap-hint">
          {ar
            ? 'أدخل حرفين على الأقل. اختر الحساب التجريبي الذي ستطبّق عليه المزايا.'
            : 'Enter at least two characters and choose a test account to receive benefits.'}
        </p>
      ) : results.isError ? (
        <p className="ap-notice ap-bad" role="alert">
          {describeError(results.error, lang)}
        </p>
      ) : results.isPending ? (
        <p role="status">{ar ? 'جارٍ البحث…' : 'Searching…'}</p>
      ) : !results.data.length ? (
        <p className="ap-notice" role="status">
          {ar
            ? 'لم نجد حسابًا مطابقًا. تحقّق من الاسم أو أدخل المعرّف كاملًا.'
            : 'No matches. Check the name or enter the full profile ID.'}
        </p>
      ) : (
        <div className="ap-grid">
          {results.data.map((provider) => (
            <button
              type="button"
              className="sb-result ap-row"
              key={provider.id}
              onClick={() => select(provider.id)}
            >
              <ProviderIdentity provider={provider} />
              <ChevronRight className="rtl:rotate-180" size={18} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function SimulationHistory({ plans, view }: { plans: AnnualPlan[]; view: AnnualSandboxView }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const labels = {
    GRANT: ar ? 'تفعيل تجريبي' : 'Grant',
    EXPIRE: ar ? 'محاكاة الانتهاء' : 'Expiry simulation',
    REVERT: ar ? 'إلغاء التجربة' : 'Reverted',
  };
  return (
    <details className="ap-card">
      <summary>
        <Clock3 size={16} aria-hidden /> {ar ? 'سجل تجارب الحساب' : 'Provider test history'} (
        {view.history.length})
      </summary>
      {!view.history.length ? (
        <p className="ap-hint">{ar ? 'لا توجد إجراءات سابقة.' : 'No previous changes.'}</p>
      ) : (
        view.history.map((event) => (
          <article className="sb-entry" key={event.version}>
            <div className="ap-row">
              <strong>
                {labels[event.action]}
                {event.planCode && (
                  <>
                    {' '}
                    · <bdi>{codeLabel(event.planCode, plans, lang)}</bdi>
                  </>
                )}
              </strong>
              <time className="ap-hint" dateTime={event.startsAt}>
                {dateLabel(event.startsAt, lang)}
              </time>
            </div>
            <p>
              <bdi>{event.reason}</bdi>
            </p>
            <p className="ap-hint">
              {ar ? 'بواسطة' : 'By'} <bdi>{event.changedByAdminId}</bdi>
              {event.endsAt && event.action === 'GRANT' && (
                <>
                  {' '}
                  · {ar ? 'نهاية المدة المحددة' : 'Scheduled end'}{' '}
                  <time dateTime={event.endsAt}>{dateLabel(event.endsAt, lang)}</time>
                </>
              )}
            </p>
          </article>
        ))
      )}
    </details>
  );
}

function ProviderTest({ adminId, plans, id, back }: Props & { id: string; back: () => void }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const client = useQueryClient();
  const queryKey = [...annualKeys.sandbox(adminId), 'profile', id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => getSandbox(id, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) => (state.data?.simulation && !state.error ? 30_000 : false),
  });
  const mutation = useMutation({
    mutationFn: (change: AnnualSandboxChange) => changeSandbox(id, change),
    retry: false,
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: async (next) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, next);
      void client.invalidateQueries({ queryKey: ['provider', 'annual-plans'] });
    },
  });
  const view = query.data;
  return (
    <>
      <div className="ap-row">
        {view && <ProviderIdentity provider={view.provider} />}
        <button type="button" className="ap-button" disabled={mutation.isPending} onClick={back}>
          {ar ? 'تغيير المهني' : 'Change provider'}
        </button>
      </div>
      {query.isError || mutation.isError ? (
        <div role="alert" className="ap-notice ap-bad ap-row">
          <p>{describeError(query.error ?? mutation.error, lang)}</p>
          <button
            type="button"
            className="ap-button"
            disabled={query.isFetching}
            onClick={async () => {
              await Promise.all([
                query.refetch(),
                client.invalidateQueries({ queryKey: annualKeys.admin(adminId) }),
              ]);
              mutation.reset();
            }}
          >
            {ar ? 'تحديث بيانات الحساب' : 'Refresh account'}
          </button>
        </div>
      ) : !view ? (
        <p role="status">{ar ? 'جارٍ تحميل الحساب…' : 'Loading provider…'}</p>
      ) : (
        <>
          {mutation.isSuccess && mutation.data.version === view.version && (
            <p role="status" className="ap-notice ap-good">
              <CheckCircle2 size={16} aria-hidden />{' '}
              {ar ? 'تم حفظ الإجراء في سجل التجارب.' : 'Change saved to the test history.'}
            </p>
          )}
          <div className="ap-row sb-state">
            <div className="ap-name">
              <span className="ap-hint">{ar ? 'الباقة الحالية' : 'Current plan'}</span>
              <strong>
                <bdi>{planName(view.current, lang)}</bdi>
              </strong>
            </div>
            {view.simulation && (
              <span className="ap-hint">
                {ar ? 'تنتهي التجربة في' : 'Test ends'}{' '}
                <time dateTime={view.simulation.endsAt}>
                  {dateLabel(view.simulation.endsAt, lang)}
                </time>
              </span>
            )}
          </div>
          {view.blocked ? (
            <p className="ap-notice ap-wait" role="status">
              {ar
                ? 'توجد دفعة أو فترة اشتراك مرتبطة بالحساب. اختر حساب اختبار آخر لتجنب التعارض.'
                : 'A payment or subscription is attached to this profile. Choose another test account to avoid a conflict.'}
            </p>
          ) : (
            <SandboxEditor
              key={JSON.stringify([
                view.version,
                view.simulation?.endsAt,
                plans.map((p) => p.version),
              ])}
              view={view}
              plans={plans}
              busy={mutation.isPending}
              updating={query.isFetching}
              submit={(change) => mutation.mutate(change)}
            />
          )}
          <SimulationHistory view={view} plans={plans} />
        </>
      )}
    </>
  );
}

export function SubscriptionSandbox({ adminId, plans }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [id, setId] = useState<string>();
  return (
    <section className="ap-stack sb-panel">
      <div className="sb-banner ap-name">
        <FlaskConical size={24} aria-hidden />
        <div>
          <h3>{ar ? 'اختبار الاشتراكات' : 'Test subscriptions'}</h3>
          <p>
            {ar
              ? 'تُطبَّق المزايا على الحساب المختار فورًا في بيئة الاختبار، دون تحويل أو إيصال.'
              : 'Apply plan benefits immediately to one test account. No transfer or receipt is required.'}
          </p>
        </div>
      </div>
      {id ? (
        <ProviderTest id={id} adminId={adminId} plans={plans} back={() => setId(undefined)} />
      ) : (
        <ProviderSearch adminId={adminId} select={setId} />
      )}
    </section>
  );
}
