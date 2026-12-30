import { PrivacyChoices } from '../tracking/PrivacyChoices';
import { Link, useParams } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { useLang } from '../../i18n/LanguageContext';
import { ServiceArtwork } from '../../components/home/ServiceArtwork';
import { BrandMark } from '../../components/BrandMark';
import { useStartRequest } from './request-entry';
import { usePublicPage } from './use-public-page';
import './landing.css';

export default function PublicService() {
  const { slug } = useParams();
  const { user, isLoading } = useAuth();
  const { lang, dir, t } = useLang();
  const ar = lang === 'ar';
  const catalog = useServiceCategories();
  const row = catalog.data?.find((item) => item.isLeaf && item.slug === slug);
  const label = ar ? row?.labelAr : row?.labelEn;
  const description = ar
    ? 'اطلب ' + label + ' وقارن عروض المهنيين حسب السعر والموعد والأعمال السابقة.'
    : 'Request ' + label + ' and compare offers by price, availability and previous work.';
  usePublicPage(
    label ? label + (ar ? ' | بأمرك' : ' | BAmrak') : '',
    description,
    '/services/' + encodeURIComponent(slug ?? ''),
    label,
  );
  const start = useStartRequest(Boolean(user));
  const related = catalog.data
    ?.filter((item) => item.isLeaf && item.parentId === row?.parentId && item.id !== row?.id)
    .slice(0, 5);
  return (
    <main className="bm" dir={dir} lang={lang}>
      <div className="mx-auto max-w-3xl space-y-6 p-5">
        <Link className="inline-flex items-center gap-3 font-bold" to="/select#services">
          <BrandMark />
          {ar ? 'جميع الخدمات' : 'All services'}
        </Link>
        <PrivacyChoices />
        {catalog.isPending ? (
          <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
        ) : catalog.isError ? (
          <button onClick={() => void catalog.refetch()}>{t('retry')}</button>
        ) : !row || !label ? (
          <h1>{ar ? 'الخدمة غير متاحة' : 'Service unavailable'}</h1>
        ) : (
          <>
            <section className="space-y-5 rounded-3xl bg-gradient-to-br from-amber-50 to-sky-50 p-7">
              <ServiceArtwork slug={row.slug} size={88} />
              <h1 className="break-words text-3xl font-extrabold">{label}</h1>
              <p>{description}</p>
              <button
                className="bm-button bm-orange"
                disabled={
                  isLoading ||
                  Boolean(user?.customerRoleRevoked || isTechnicalOnlySession(user?.roles))
                }
                onClick={() => start(label, row.id, '')}
              >
                {ar ? 'اطلب الخدمة' : 'Request service'}
              </button>
            </section>
            <h2 className="text-xl font-bold">
              {ar ? 'ماذا أكتب في الطلب؟' : 'What should I include?'}
            </h2>
            <p>
              {ar
                ? 'اذكر ما تريد إصلاحه أو تركيبه وعدد القطع، وأضف صورًا إن أمكن. حدّد موقع العمل والوقت المناسب، ثم راجع طلبك قبل إرساله.'
                : 'Describe the work and number of items. Add photos if possible, choose a location and time, then review your request.'}
            </p>
            <h2 className="text-xl font-bold">
              {ar ? 'كيف يُحدَّد السعر؟' : 'How is the price set?'}
            </h2>
            <p>
              {ar
                ? 'يقدّم كل مهني عرضه بناءً على تفاصيل طلبك. تحقق مما إذا كان العرض يشمل المواد والنقل قبل قبوله.'
                : 'Each professional quotes based on your request. Check whether materials and travel are included before accepting.'}
            </p>
            <nav className="flex flex-wrap gap-4 text-blue-800 underline">
              {related?.map((item) => (
                <Link key={item.id} to={'/services/' + item.slug}>
                  {ar ? item.labelAr : item.labelEn}
                </Link>
              ))}
              <Link to="/tools">{ar ? 'أدوات مفيدة' : 'Useful tools'}</Link>
            </nav>
          </>
        )}
      </div>
    </main>
  );
}
