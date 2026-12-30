import { nativeRuntime } from '../../../runtime/environment';
import { ArrowRight, BriefcaseBusiness, House, Smartphone } from 'lucide-react';
import { Link } from 'react-router';
import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';
import { useLang } from '../../i18n/LanguageContext';
import { authLink } from '../explore/auth-link';
import { storeLinks } from './app-destinations';

const descriptions = nativeRuntime
  ? {
      provider: {
        ar: 'استقبل الطلبات في نطاق عملك وحدّد سعر كل عرض بعد اعتماد ملفك.',
        en: 'Once approved, find work in your area and set your own prices.',
      },
      seeker: {
        ar: 'أضف الصور والتفاصيل، ثم اختر العرض المناسب لك.',
        en: 'Add details and photos, then choose the offer that suits you.',
      },
    }
  : {
      provider: {
        ar: 'تعرّف على الباقات والأدوات. بعد اعتماد ملفك، استقبل الطلبات ضمن نطاق عملك وحدّد سعر كل عرض.',
        en: 'Explore tools and plans. Once approved, find work in your area and set your own prices.',
      },
      seeker: {
        ar: 'ابدأ على الويب، وأضف الصور والتفاصيل، ثم اختر العرض المناسب لك.',
        en: 'Start on the web, add details and photos, then choose the offer that suits you.',
      },
    };

export function AppAccess({ signedIn }: { signedIn: boolean }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <section className="bm-wrap bm-section" id="apps" aria-labelledby="bm-apps">
      <h2 id="bm-apps">{ar ? 'اطلب خدمة أو قدّم خبرتك' : 'Get help or offer your skills'}</h2>
      <div className="bm-roles" data-testid="app-cards-primary">
        {(['seeker', 'provider'] as const).map((app) => {
          const pro = app === 'provider';
          const Icon = pro ? BriefcaseBusiness : House;
          const links = storeLinks(app);
          const open = () => setIntendedApp(app);
          return (
            <article className={'bm-role bm-' + app} key={app}>
              <Icon aria-hidden size={29} />
              <h3>
                {pro
                  ? ar
                    ? 'تعمل في الصيانة؟'
                    : 'Work in home services?'
                  : ar
                    ? 'تحتاج إلى مساعدة؟'
                    : 'Need a hand?'}
              </h3>
              <p>{descriptions[app][lang]}</p>
              <div className="bm-options">
                <Link
                  className="bm-button"
                  data-testid={`app-card-${app}`}
                  onClick={open}
                  to={signedIn ? INTENDED_APP_PATHS[app] : pro ? '/explore/pro' : '/explore'}
                >
                  {pro
                    ? ar
                      ? 'أنا مقدّم خدمة'
                      : 'I am a professional'
                    : ar
                      ? 'أحتاج إلى خدمة'
                      : 'I need a service'}
                  <ArrowRight className="bm-arrow" size={17} aria-hidden />
                </Link>
                {!signedIn && (
                  <Link
                    onClick={open}
                    data-testid={`app-signin-${app}`}
                    to={INTENDED_APP_PATHS[app]}
                  >
                    {ar ? 'تسجيل الدخول' : 'Sign in'}
                  </Link>
                )}
                {pro && !signedIn && (
                  <Link {...authLink('provider', '/signup')}>
                    {ar ? 'انضم كمهني' : 'Join as a pro'}
                  </Link>
                )}
              </div>
              {!nativeRuntime && (
                <div className="bm-stores">
                  <Smartphone size={17} aria-hidden />
                  {links.length
                    ? links.map(({ url, label, onClick }) => (
                        <a
                          href={url}
                          onClick={onClick}
                          key={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {label}
                        </a>
                      ))
                    : ar
                      ? 'استخدم الويب الآن. روابط التطبيق غير متاحة بعد.'
                      : 'Use the web now. App downloads are not available yet.'}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
