import { ArrowUp, ArrowUpRight, BriefcaseBusiness, CircleHelp, House, Info } from 'lucide-react';
import { Link } from 'react-router';
import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';
import { nativeRuntime } from '../../../runtime/environment';
import { CUSTOMER_ROUTES, TAB_PATHS } from '../../components/home/home-paths';
import { useLang } from '../../i18n/LanguageContext';
import { authLink, type GuestApp } from '../explore/auth-link';
import { LEGAL_PAGE_IDS, LEGAL_PAGE_TITLES, legalPath } from '../legal/copy/legal-navigation.copy';
import { StoreBadges } from './StoreBadges';
import './landing-footer.css';

function RoleLink({ app, to, children }: { app: GuestApp; to: string; children: string }) {
  return (
    <Link to={to} onClick={() => setIntendedApp(app)}>
      {children}
    </Link>
  );
}

export function LandingFooter({ signedIn }: { signedIn: boolean }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <footer className="bm-landing-footer" data-testid="app-cards-secondary">
      <div className="bm-wrap">
        <div className="bm-footer-intro">
          <div className="bm-footer-brand">
            <img src="/bamrak/mark.svg" width="60" height="60" alt="" />
            <div>
              <h2>{ar ? 'بأمرك' : 'BAmrak'}</h2>
              <p>{ar ? 'تطبيق واحد للعميل والمهني' : 'One app for customers and professionals'}</p>
            </div>
          </div>
          {!nativeRuntime && <StoreBadges />}
          <a className="bm-choose-role" href="#apps">
            {ar ? 'اختر دورك' : 'Choose your role'}
            <ArrowUpRight size={18} className="bm-arrow" aria-hidden />
          </a>
        </div>

        <div className="bm-footer-links">
          <nav aria-labelledby="bm-footer-customers">
            <h3 id="bm-footer-customers">
              <House size={20} aria-hidden />
              {ar ? 'للعملاء' : 'For customers'}
            </h3>
            <RoleLink app="seeker" to={signedIn ? INTENDED_APP_PATHS.seeker : '/explore'}>
              {ar ? 'مساحة العميل' : 'Customer area'}
            </RoleLink>
            <a href="#services">{ar ? 'تصفّح الخدمات' : 'Browse services'}</a>
            <a href="#professionals">{ar ? 'دليل المهنيين' : 'Find professionals'}</a>
            <RoleLink app="seeker" to={CUSTOMER_ROUTES.requests}>
              {ar ? 'طلباتي' : 'My requests'}
            </RoleLink>
            <RoleLink app="seeker" to={TAB_PATHS.bookings}>
              {ar ? 'حجوزاتي' : 'My bookings'}
            </RoleLink>
          </nav>
          <nav aria-labelledby="bm-footer-pros">
            <h3 id="bm-footer-pros">
              <BriefcaseBusiness size={20} aria-hidden />
              {ar ? 'للمهنيين' : 'For professionals'}
            </h3>
            <RoleLink app="provider" to={signedIn ? INTENDED_APP_PATHS.provider : '/explore/pro'}>
              {ar ? 'مساحة المهني' : 'Professional area'}
            </RoleLink>
            {signedIn ? (
              <RoleLink app="provider" to="/provider/profile">
                {ar ? 'ملفي المهني' : 'Professional profile'}
              </RoleLink>
            ) : (
              <Link {...authLink('provider', '/signup')}>
                {ar ? 'انضم كمهني' : 'Join as a pro'}
              </Link>
            )}
            <RoleLink app="provider" to="/provider/jobs">
              {ar ? 'الطلبات المتاحة' : 'Available jobs'}
            </RoleLink>
            <RoleLink app="provider" to="/provider/bids">
              {ar ? 'عروضي' : 'My offers'}
            </RoleLink>
            <RoleLink app="provider" to="/provider/bookings">
              {ar ? 'حجوزات العمل' : 'Job bookings'}
            </RoleLink>
          </nav>
          <nav aria-labelledby="bm-footer-help">
            <h3 id="bm-footer-help">
              <CircleHelp size={20} aria-hidden />
              {ar ? 'المساعدة' : 'Help and tools'}
            </h3>
            <a href="#how">{ar ? 'كيف يعمل بأمرك؟' : 'How it works'}</a>
            <a href="#faq">{ar ? 'الأسئلة الشائعة' : 'FAQ'}</a>
            <Link to="/tools">{ar ? 'أدوات مفيدة' : 'Useful tools'}</Link>
            <RoleLink app="seeker" to="/home/support">
              {ar ? 'دعم العملاء' : 'Customer support'}
            </RoleLink>
            <RoleLink app="provider" to="/provider/support">
              {ar ? 'دعم المهنيين' : 'Professional support'}
            </RoleLink>
          </nav>
          <nav aria-labelledby="bm-footer-about">
            <h3 id="bm-footer-about">
              <Info size={20} aria-hidden />
              {ar ? 'عن بأمرك' : 'About BAmrak'}
            </h3>
            {LEGAL_PAGE_IDS.map((id) => (
              <Link key={id} to={legalPath(id)}>
                {LEGAL_PAGE_TITLES[id][lang]}
              </Link>
            ))}
          </nav>
        </div>

        <div className="bm-footer-end">
          <small>
            © {new Date().getFullYear()}{' '}
            {ar ? 'جميع الحقوق محفوظة لتطبيق بأمرك' : 'BAmrak. All rights reserved.'}
          </small>
          <Link data-testid="app-card-admin" to="/admin" onClick={() => setIntendedApp('admin')}>
            {ar ? 'الإدارة' : 'Administration'}
          </Link>
          <Link to="/technical/login">{ar ? 'دخول الفريق التقني' : 'Technical team sign-in'}</Link>
          <a href="#start">
            {ar ? 'العودة للأعلى' : 'Back to top'}
            <ArrowUp size={16} aria-hidden />
          </a>
        </div>
      </div>
    </footer>
  );
}
