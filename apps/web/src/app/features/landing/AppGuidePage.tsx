import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArrowUpRight, BriefcaseBusiness, House, UserPlus } from 'lucide-react';
import { nativeRuntime } from '../../../runtime/environment';
import { useAuth } from '../../../lib/auth-provider';
import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { useLang } from '../../i18n/LanguageContext';
import { authLink } from '../explore/auth-link';
import { PublicDocument, PublicLayout } from './PublicDocument';
import { storeLinks } from './app-destinations';
import { marketplaceEntry } from './app-entry';
import { appGuides } from './app-guides';
import { useStartRequest } from './request-entry';
import { serviceLabel } from './service-examples';

function CustomerRequest({ signedIn }: { signedIn: boolean }) {
  const ar = useLang().lang === 'ar';
  const { data, isPending, isError } = useServiceCategories();
  const [id, setId] = useState('');
  const start = useStartRequest(signedIn);
  const services = data?.filter((item) => item.isLeaf && serviceLabel(item, ar));
  if (isError || (!isPending && !services?.length)) return null;
  const selected = services?.find((item) => item.id === id);
  return (
    <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-[1_1_16rem] font-bold">
          {ar ? 'ما الخدمة التي تحتاجها؟' : 'Which service do you need?'}
          <select
            className="mt-2 block min-h-12 w-full rounded-xl border border-slate-400 px-3 text-base font-normal"
            disabled={isPending}
            value={selected?.id ?? ''}
            onChange={(event) => setId(event.target.value)}
          >
            <option value="" disabled>
              {isPending
                ? ar
                  ? 'جارٍ التحميل…'
                  : 'Loading…'
                : ar
                  ? 'اختر خدمة'
                  : 'Choose a service'}
            </option>
            {services?.map((item) => (
              <option key={item.id} value={item.id}>
                {serviceLabel(item, ar)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="bm-button bm-orange w-full sm:w-auto"
          disabled={!selected}
          onClick={() => selected && start(serviceLabel(selected, ar), selected.id, '')}
        >
          {ar ? 'ابدأ طلب الخدمة' : 'Start a request'}
        </button>
      </div>
      <p className="mt-2 text-sm">
        {ar
          ? 'أضف التفاصيل وراجع طلبك قبل إرساله.'
          : 'Add details and review your request before sending.'}
      </p>
    </div>
  );
}

export default function AppGuidePage() {
  const ar = useLang().lang === 'ar';
  const { pathname } = useLocation();
  const { user, isLoading } = useAuth();
  const page = appGuides(ar).find((item) => item.path === pathname.replace(/\/$/, ''));
  if (!page) return null;
  const professional = page.path === '/apps/professional';
  const role = professional ? 'provider' : 'seeker';
  const Icon = professional ? BriefcaseBusiness : House;
  const stores = storeLinks(role);
  const entry = marketplaceEntry(user);
  const available = !user || (professional ? entry.professional || entry.canApply : entry.customer);
  const target = user ? INTENDED_APP_PATHS[role] : professional ? '/explore/pro' : '/explore';
  return (
    <PublicLayout>
      <PublicDocument page={page}>
        {!professional && !isLoading && available && (
          <CustomerRequest key={user?.id ?? 'guest'} signedIn={Boolean(user)} />
        )}
        <section className="bm-guide-start">
          {professional && !isLoading && !user && (
            <Link className="bm-button" {...authLink('provider', '/signup')}>
              <UserPlus aria-hidden size={19} />
              {ar ? 'سجّل كمهني' : 'Register as a professional'}
            </Link>
          )}
          {!isLoading && available && (
            <Link className="bm-button" to={target} onClick={() => setIntendedApp(role)}>
              <Icon aria-hidden size={19} />
              {professional
                ? ar
                  ? 'افتح قسم المهني'
                  : 'Open professional area'
                : ar
                  ? 'افتح قسم العميل'
                  : 'Open customer area'}
            </Link>
          )}
          {stores.map(({ url, label, onClick }) => (
            <a key={url} href={url} onClick={onClick} rel="noreferrer" className="bm-button">
              {label}
              <ArrowUpRight size={16} aria-hidden />
            </a>
          ))}
          {!nativeRuntime && !stores.length && (
            <p>
              {ar
                ? 'يمكنك استخدام بأمرك من متصفّح الهاتف دون تنزيل التطبيق.'
                : 'Use BAmrak in your mobile browser without installing the app.'}
            </p>
          )}
        </section>
      </PublicDocument>
    </PublicLayout>
  );
}
