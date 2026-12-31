import { ArrowRight, BriefcaseBusiness, House } from 'lucide-react';
import { Link } from 'react-router';
import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';
import { useLang } from '../../i18n/LanguageContext';
import { authLink } from '../explore/auth-link';
import { marketplaceEntry, type MarketplaceIdentity } from './app-entry';

const roles = {
  seeker: {
    Icon: House,
    title: { ar: 'تحتاج إلى مساعدة؟', en: 'Need a hand?' },
    description: {
      ar: 'صِف العمل وأضف الصور، ثم قارن العروض واختر المهني المناسب.',
      en: 'Describe the job, add photos and compare quotes before you book.',
    },
    preview: { ar: 'أحتاج إلى خدمة', en: 'I need a service' },
    open: { ar: 'الدخول كعميل', en: 'Continue as customer' },
    signup: { ar: 'إنشاء حساب عميل', en: 'Create a customer account' },
  },
  provider: {
    Icon: BriefcaseBusiness,
    title: { ar: 'تعمل في الصيانة؟', en: 'Work in home services?' },
    description: {
      ar: 'أكمل ملفك المهني. بعد اعتماده، استقبل طلبات في منطقتك وقدّم عروضك.',
      en: 'Complete your profile. Once approved, find work nearby and send quotes.',
    },
    preview: { ar: 'أنا مقدّم خدمة', en: 'I am a professional' },
    open: { ar: 'الدخول كمهني', en: 'Continue as professional' },
    signup: { ar: 'انضم كمهني', en: 'Join as a pro' },
  },
};

export function AppAccess({ user }: { user: MarketplaceIdentity | null }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { customer, professional, canApply } = marketplaceEntry(user);
  return (
    <section className="bm-wrap bm-section" id="apps" aria-labelledby="bm-apps">
      <h2 id="bm-apps">{ar ? 'اطلب خدمة أو قدّم خبرتك' : 'Get help or offer your skills'}</h2>
      {(!user || customer) && (
        <p className="bm-account-note">
          {professional
            ? ar
              ? 'بدّل بين دوريك من ملفك الشخصي في أي وقت.'
              : 'Switch roles any time from your profile.'
            : ar
              ? 'حساب واحد للعميل والمهني. يمكنك إضافة ملف مهني إلى حسابك في أي وقت.'
              : 'One account for both roles. Add a professional profile at any time.'}
        </p>
      )}
      <div className="bm-roles" data-testid="app-cards-primary">
        {(['seeker', 'provider'] as const).map((app) => {
          const pro = app === 'provider';
          const { Icon, title, description, preview, open, signup } = roles[app];
          const available = !user || (pro ? professional || canApply : customer);
          const action = !user ? preview : pro && canApply ? signup : open;
          return (
            <article className={'bm-role bm-' + app} key={app}>
              <h3 className="flex items-center gap-2">
                <Icon aria-hidden size={24} className="shrink-0" />
                {title[lang]}
              </h3>
              {available ? (
                <>
                  <p>
                    {pro && professional
                      ? ar
                        ? 'تابع حالة ملفك المهني وأدر عروضك وحجوزاتك.'
                        : 'Check your application status and manage quotes and bookings.'
                      : description[lang]}
                  </p>
                  <div className="bm-options">
                    <Link
                      className="bm-button"
                      data-testid={`app-card-${app}`}
                      onClick={() => setIntendedApp(app)}
                      to={user ? INTENDED_APP_PATHS[app] : pro ? '/explore/pro' : '/explore'}
                    >
                      {action[lang]}
                      <ArrowRight className="bm-arrow" size={17} aria-hidden />
                    </Link>
                    {!user && (
                      <>
                        <Link data-testid={`app-signup-${app}`} {...authLink(app, '/signup')}>
                          {signup[lang]}
                        </Link>
                        <Link
                          data-testid={`app-signin-${app}`}
                          onClick={() => setIntendedApp(app)}
                          to={INTENDED_APP_PATHS[app]}
                        >
                          {ar ? 'تسجيل الدخول' : 'Sign in'}
                        </Link>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <p>
                  {ar
                    ? 'هذا الخيار غير متاح لحسابك.'
                    : 'This option is unavailable for your account.'}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
