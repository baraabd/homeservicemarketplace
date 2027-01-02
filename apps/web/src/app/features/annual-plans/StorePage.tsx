import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, Layers3, RotateCw, ShieldCheck } from 'lucide-react';
import type { StoreCatalog } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import {
  catalogPlatform,
  connectStore,
  storePlatform,
  type Offer,
} from '../../../runtime/store-billing';
import { LangToggle, LanguageProvider, useLang } from '../../i18n/LanguageContext';
import './store.css';

const endpoint = '/v1/me/annual-plans/store';
async function loadStore(signal: AbortSignal) {
  const { data } = await api.post<StoreCatalog>(
    endpoint,
    { platform: catalogPlatform },
    { signal },
  );
  const session =
    storePlatform && data.store && !signal.aborted
      ? await connectStore(data.store, data.countryCode).catch(() => null)
      : null;
  return { catalog: data, session };
}

function PlanOption({
  offer,
  busy,
  onChoose,
}: {
  offer: Offer;
  busy: boolean;
  onChoose: () => void;
}) {
  const ar = useLang().lang === 'ar';
  return (
    <article className="store-option">
      <h3>{ar ? offer.nameAr : offer.nameEn}</h3>
      <dl>
        <div>
          <dt>{ar ? 'التخصصات' : 'Specialties'}</dt>
          <dd>{offer.maxSpecialties ?? (ar ? 'بلا حد' : 'Unlimited')}</dd>
        </div>
        <div>
          <dt>{ar ? 'أعمال متزامنة' : 'Concurrent jobs'}</dt>
          <dd>{offer.maxConcurrentActiveJobs}</dd>
        </div>
        <div>
          <dt>{ar ? 'نطاق الخدمة' : 'Service radius'}</dt>
          <dd>
            {offer.maxRadiusKm === null ? (
              ar ? (
                'بلا حد'
              ) : (
                'Unlimited'
              )
            ) : (
              <>
                {offer.maxRadiusKm} {ar ? 'كم' : 'km'}
              </>
            )}
          </dd>
        </div>
      </dl>
      <button disabled={busy} onClick={onChoose}>
        {ar ? 'اشترك مقابل' : 'Subscribe for'} <bdi>{offer.price}</bdi> {ar ? 'سنويًا' : 'per year'}
      </button>
    </article>
  );
}

function Subscription({ userId }: { userId: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [notice, setNotice] = useState<'confirmed' | 'pending' | 'none' | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['store-subscription', userId, catalogPlatform],
    queryFn: ({ signal }) => loadStore(signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    enabled: Boolean(catalogPlatform && userId),
  });
  const catalog = query.data?.catalog;
  const session = query.data?.session;
  const membership = catalog?.membership;
  const storeName =
    (membership?.platform ?? catalogPlatform) === 'mobile-ios' ? 'App Store' : 'Google Play';
  const locked = busy || query.isFetching;
  const reconcile = async (offer?: Offer) => {
    if (!session || locked) return;
    setBusy(true);
    setNotice(null);
    try {
      if (offer) {
        const { data } = await api.post<StoreCatalog>(endpoint, {
          platform: storePlatform,
          reserve: offer.productId,
        });
        if (
          data.store?.appUserId !== catalog?.store?.appUserId ||
          !data.store?.products.some(
            (p) => p.productId === offer.productId && p.annualPriceSyp === offer.annualPriceSyp,
          )
        )
          throw new Error('Subscription changed');
        await offer.purchase();
      } else {
        await session.restore();
      }
      await api.post(endpoint + '/verify');
      const result = await query.refetch({ throwOnError: true });
      const term = result.data?.catalog.membership;
      setNotice(term ? 'confirmed' : offer ? 'pending' : 'none');
    } catch {
      setNotice('pending');
      await query.refetch();
    } finally {
      setBusy(false);
    }
  };
  if (!catalogPlatform || !userId)
    return (
      <p role="status">
        {ar
          ? 'يلزم حساب مهني ومتجر مدعوم.'
          : 'A professional account and a supported store are required.'}
      </p>
    );
  if (query.isError || !catalog)
    return query.isError ? (
      <div role="alert">
        <p>{ar ? 'تعذّر تحميل اشتراكك.' : 'Your subscription could not be loaded.'}</p>
        <button disabled={locked} onClick={() => void query.refetch()}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
      </div>
    ) : (
      <p role="status">{ar ? 'نتحقق من اشتراكك…' : 'Checking your subscription…'}</p>
    );
  return (
    <>
      <section className="store-current">
        <span>
          <BadgeCheck aria-hidden size={19} />
          {ar ? 'باقتك الحالية' : 'Your current plan'}
        </span>
        <h2>{ar ? catalog.current.nameAr : catalog.current.nameEn}</h2>
        {membership && (
          <>
            <p>
              {membership.autoRenew
                ? ar
                  ? 'التجديد التلقائي في'
                  : 'Renews on'
                : ar
                  ? 'صالحة حتى'
                  : 'Valid through'}{' '}
              <bdi>
                {new Date(membership.expiresAt).toLocaleDateString(lang, { dateStyle: 'long' })}
              </bdi>
            </p>
            {membership.platform !== storePlatform ? (
              <p>
                {ar ? 'تُدار هذه الباقة من اشتراكات' : 'Manage this plan in your subscriptions on'}{' '}
                <bdi>{storeName}</bdi>
              </p>
            ) : (
              <a
                href={
                  membership.platform === 'mobile-ios'
                    ? 'https://apps.apple.com/account/subscriptions'
                    : 'https://play.google.com/store/account/subscriptions'
                }
                target="_blank"
                rel="noopener noreferrer"
              >
                {ar ? 'إدارة التجديد أو الإلغاء في' : 'Manage renewal or cancel in'}{' '}
                <bdi>{storeName}</bdi>
              </a>
            )}
          </>
        )}
      </section>
      <div role="status" aria-live="polite">
        {busy
          ? ar
            ? 'جارٍ التحقق مع المتجر…'
            : 'Checking with the store…'
          : notice === 'confirmed'
            ? ar
              ? 'تم تأكيد اشتراك المتجر.'
              : 'Store subscription verified.'
            : notice === 'pending'
              ? ar
                ? 'لم نتأكد من اكتمال الشراء. إن خُصم مبلغ، استعد مشترياتك قبل أي محاولة أخرى.'
                : 'Purchase unconfirmed. If charged, restore purchases before trying again.'
              : notice === 'none'
                ? ar
                  ? 'لم نجد اشتراكًا نشطًا لهذا الحساب في المتجر.'
                  : 'No active subscription was found for this account.'
                : null}
      </div>
      {session?.offers.length ? (
        <>
          <h2>{ar ? 'اختر خطتك السنوية' : 'Choose your annual plan'}</h2>
          <p>
            {ar
              ? 'تمنحك الباقة أدوات رقمية للعمل. يتجدد الاشتراك سنويًا بالسعر المعروض حتى تلغيه من إعدادات اشتراكات المتجر قبل التجديد.'
              : 'Get digital tools for your work. Your subscription renews annually at the displayed price until cancelled in store settings before renewal.'}
          </p>
          <div className="store-options">
            {session.offers.map((offer) => (
              <PlanOption
                key={offer.productId}
                offer={offer}
                busy={locked}
                onChoose={() => void reconcile(offer)}
              />
            ))}
          </div>
        </>
      ) : (
        !membership && (
          <section className="store-note">
            <Layers3 aria-hidden />
            <p>
              {catalog.blocked
                ? ar
                  ? 'لديك باقة أو عملية شراء قيد التحقق. حدّث الحالة قبل إجراء دفعة أخرى.'
                  : 'A plan or payment is in progress. Refresh your status before paying again.'
                : catalog.store && !session
                  ? ar
                    ? 'تعذّر الاتصال بالمتجر. حاول مجددًا.'
                    : 'The store could not be reached. Try again.'
                  : ar
                    ? 'شراء باقات جديدة غير متاح حاليًا في متجرك. يمكنك الاستمرار باستخدام مزايا باقتك الحالية.'
                    : 'New subscriptions are unavailable in your store. You can continue using your current plan.'}
            </p>
          </section>
        )
      )}
      <div className="store-tools">
        {session && (
          <button disabled={locked} onClick={() => void reconcile()}>
            {ar ? 'استعادة المشتريات' : 'Restore purchases'}
          </button>
        )}
        <button
          disabled={locked}
          onClick={() => {
            setNotice(null);
            void query.refetch();
          }}
        >
          <RotateCw aria-hidden size={16} />
          {ar ? 'تحديث الحالة' : 'Refresh status'}
        </button>
      </div>
      <p className="store-note">
        <ShieldCheck aria-hidden />
        {ar
          ? 'أجرة الزيارة والإصلاح منفصلة عن اشتراك الباقة.'
          : 'Visits and repairs are paid separately from your subscription.'}
      </p>
    </>
  );
}

function StoreScreen() {
  const { user } = useAuth();
  const { lang, dir, darkMode } = useLang();
  const ar = lang === 'ar';
  const id = user?.roles?.includes('provider') ? user.id : '';
  return (
    <main className={darkMode ? 'store-page dark' : 'store-page'} dir={dir} lang={lang}>
      <div className="store-content">
        <nav>
          <Link to="/provider/profile">
            <ArrowLeft className="rtl:rotate-180" size={18} aria-hidden />
            {ar ? 'الملف الشخصي' : 'Profile'}
          </Link>
          <LangToggle />
        </nav>
        <h1>{ar ? 'اشتراكي' : 'My subscription'}</h1>
        <Subscription key={id} userId={id} />
        <footer>
          <Link to="/legal/terms">{ar ? 'شروط الخدمة' : 'Terms of service'}</Link>
          <Link to="/legal/privacy">{ar ? 'الخصوصية' : 'Privacy'}</Link>
        </footer>
      </div>
    </main>
  );
}
export default function StorePage() {
  return (
    <LanguageProvider>
      <StoreScreen />
    </LanguageProvider>
  );
}
