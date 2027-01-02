import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { X } from 'lucide-react';
import { setIntendedApp } from '../../../../lib/intended-app';
import { nativeRuntime } from '../../../../runtime/environment';
import { useLang } from '../../../i18n/LanguageContext';
import { SITE } from '../search-identity';
import { ResponsibleUseGuide } from './ResponsibleUseGuide';
import type { FooterAccess } from './footer-links';
import qr from './web-entry.svg';

const headings = {
  guide: { ar: 'دليل الاستخدام المسؤول', en: 'Responsible use guide' },
  support: { ar: 'الدعم والمساعدة', en: 'Help and support' },
  cities: { ar: 'مناطق الخدمة في سوريا', en: 'Service areas in Syria' },
  more: { ar: 'روابط أخرى', en: 'More links' },
  ios: { ar: 'بأمرك على آيفون', en: 'BAmrak on iPhone' },
  android: { ar: 'بأمرك على أندرويد', en: 'BAmrak on Android' },
  qr: { ar: 'افتح بأمرك على هاتفك', en: 'Open BAmrak on your phone' },
  join: { ar: 'انضم كمهني', en: 'Join as a professional' },
};

export type FooterPanel = keyof typeof headings;

function AppGuides({ ar }: { ar: boolean }) {
  return (
    <>
      <Link to="/apps/customer">{ar ? 'دليل العميل' : 'Customer guide'}</Link>
      <Link to="/apps/professional">{ar ? 'دليل المهني' : 'Professional guide'}</Link>
    </>
  );
}

function MoreLinks({ access }: { access: FooterAccess }) {
  const ar = useLang().lang === 'ar';
  return (
    <>
      {!nativeRuntime && (
        <>
          <Link to="/about">{ar ? 'من نحن' : 'About us'}</Link>
          <Link to="/press">{ar ? 'المركز الإعلامي' : 'Press room'}</Link>
          <AppGuides ar={ar} />
          {access.request && (
            <Link
              to={access.signedIn ? '/home' : '/explore'}
              onClick={() => setIntendedApp('seeker')}
            >
              {ar ? 'قسم العميل' : 'Customer area'}
            </Link>
          )}
          {(access.join || access.professional) && (
            <>
              <Link to="/explore/pro">{ar ? 'مزايا العمل والباقات' : 'Benefits and plans'}</Link>
              <Link
                to={access.signedIn ? '/provider' : '/explore/pro'}
                onClick={() => setIntendedApp('provider')}
              >
                {ar ? 'قسم المهني' : 'Professional area'}
              </Link>
            </>
          )}
          <Link to="/staff">{ar ? 'دخول الموظفين' : 'Staff sign-in'}</Link>
          <Link to="/technical/login">{ar ? 'دخول الفريق التقني' : 'Technical team sign-in'}</Link>
        </>
      )}
      <a href="#how">{ar ? 'كيف يعمل؟' : 'How it works'}</a>
      <a href="#apps">{ar ? 'حسابك' : 'Your account'}</a>
      <Link to="/cities">{ar ? 'دليل المدن' : 'City guides'}</Link>
      <Link to="/faq">{ar ? 'الأسئلة الشائعة' : 'FAQ'}</Link>
    </>
  );
}

interface Props {
  panel: FooterPanel;
  access: FooterAccess;
  onChange: (panel: FooterPanel | null) => void;
}

export function FooterDialog({ panel, access, onChange }: Props) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    dialog.querySelector('button')?.focus({ preventScroll: true });
  }, [panel]);

  return (
    <dialog
      ref={ref}
      dir={dir}
      lang={lang}
      aria-labelledby="market-panel-title"
      className="market-panel"
      onClose={() => onChange(null)}
      onClick={(event) => {
        if (
          event.target === event.currentTarget ||
          (event.target instanceof Element && event.target.closest('a'))
        )
          event.currentTarget.close();
      }}
    >
      <div>
        <header>
          <h2 id="market-panel-title">{headings[panel][lang]}</h2>
          <button
            type="button"
            aria-label={ar ? 'إغلاق' : 'Close'}
            onClick={() => ref.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </header>
        {panel === 'guide' && <ResponsibleUseGuide ar={ar} onSupport={() => onChange('support')} />}
        {panel === 'support' && (
          <>
            <p>
              {ar
                ? 'لديك سؤال عن حسابك أو حجزك؟ افتح «المساعدة» من حسابك في بأمرك، ثم أنشئ تذكرة دعم. أضف رقم الطلب إن وجد واشرح ما حدث.'
                : 'For questions about an account or booking, open Help in your account and create a ticket. Include your request number if available and explain what happened.'}
            </p>
            {access.support ? (
              <Link to={access.support}>{ar ? 'افتح قسم المساعدة' : 'Open help'}</Link>
            ) : (
              !access.signedIn && (
                <a href="#apps">{ar ? 'الدخول إلى حسابي' : 'Sign in to my account'}</a>
              )
            )}
            <Link to="/faq">{ar ? 'الأسئلة الشائعة' : 'FAQ'}</Link>
            <Link to="/legal/contact">{ar ? 'صفحة التواصل' : 'Contact us'}</Link>
          </>
        )}
        {panel === 'cities' && (
          <>
            <p>
              {ar
                ? 'تتوفّر الخدمات داخل سوريا بحسب الحيّ والتخصّص ومواعيد المهنيين. حدّد منطقتك عند تقديم الطلب حتى يصل إلى المهنيين الذين يخدمونها.'
                : 'Availability in Syria varies by neighbourhood, specialty and schedule. Select your area so professionals who serve it can see your request.'}
            </p>
            <Link to="/cities">{ar ? 'استعرض دليل المدن' : 'Browse city guides'}</Link>
          </>
        )}
        {panel === 'join' && access.join && (
          <>
            <p>
              {ar
                ? 'أضف تخصّصك ومناطق عملك ومواعيدك، ثم شارك نماذج من أعمالك وأرسل ملفك للمراجعة.'
                : 'List your trade, service areas and availability. Add examples of your work and submit your profile for review.'}
            </p>
            <Link
              to={access.signedIn ? '/provider' : '/explore/pro'}
              onClick={() => setIntendedApp('provider')}
            >
              {access.signedIn
                ? ar
                  ? 'أكمل ملفك المهني'
                  : 'Complete your professional profile'
                : ar
                  ? 'استكشف مزايا المهنيين'
                  : 'Explore professional benefits'}
            </Link>
          </>
        )}
        {panel === 'more' && (
          <nav>
            <MoreLinks access={access} />
          </nav>
        )}
        {(panel === 'ios' || panel === 'android') && (
          <>
            <p>
              {ar
                ? 'رابط التنزيل غير متاح حاليًا. يمكنك استخدام بأمرك من المتصفح على هاتفك دون تثبيت.'
                : 'A download link is currently unavailable. Use BAmrak in your phone’s browser without installing anything.'}
            </p>
            <a href="#apps">{ar ? 'استخدم نسخة الويب' : 'Use the web app'}</a>
            <AppGuides ar={ar} />
          </>
        )}
        {panel === 'qr' && (
          <>
            <p>
              {ar
                ? 'امسح الرمز بكاميرا هاتفك لفتح خيارات الدخول على موقع بأمرك.'
                : 'Scan this code with your phone camera to open BAmrak’s sign-in options.'}
            </p>
            <img
              src={qr}
              width={220}
              height={220}
              alt={ar ? 'رمز فتح بأمرك على الويب' : 'BAmrak web QR code'}
            />
            <a href={SITE + '/#apps'} dir="ltr">
              bamrak.com/#apps
            </a>
          </>
        )}
      </div>
    </dialog>
  );
}
