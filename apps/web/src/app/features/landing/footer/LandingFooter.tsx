import { useState } from 'react';
import { Link } from 'react-router';
import {
  BriefcaseBusiness,
  Headset,
  Mail,
  MapPin,
  Moon,
  ShieldCheck,
  Sun,
  Wrench,
} from 'lucide-react';
import { setIntendedApp } from '../../../../lib/intended-app';
import { nativeRuntime } from '../../../../runtime/environment';
import { useLang } from '../../../i18n/LanguageContext';
import {
  LEGAL_PAGE_IDS,
  LEGAL_PAGE_TITLES,
  legalPath,
} from '../../legal/copy/legal-navigation.copy';
import type { MarketplaceIdentity } from '../app-entry';
import { useStartRequest } from '../request-entry';
import { socialProfiles } from '../search-identity';
import { BrandIcon } from './BrandIcon';
import { FooterApps } from './FooterApps';
import { FooterDialog, type FooterPanel } from './FooterDialog';
import { footerAccess, publicContacts, type FooterAccess } from './footer-links';
import skyline from './skyline.svg';
import './footer.css';

type OpenPanel = (panel: FooterPanel) => void;

function Invitation({ access, open }: { access: FooterAccess; open: OpenPanel }) {
  const ar = useLang().lang === 'ar';
  const startRequest = useStartRequest(access.signedIn);
  return (
    <section className="market-banner" aria-labelledby="market-headline">
      <div className="market-scene">
        <img src={skyline} width="750" height="360" alt="" loading="lazy" decoding="async" />
      </div>
      <div className="market-message">
        <h2 id="market-headline">
          {ar ? 'راحة البيت تبدأ' : 'Home repairs start'}{' '}
          <em>{ar ? 'باتفاق واضح' : 'with a clear agreement'}</em>
        </h2>
        <p>
          {ar
            ? 'صِف ما يحتاجه منزلك، وقارن عروض المهنيين في منطقتك. اتّفق مع المهني على تفاصيل العمل والتكلفة وموعد الزيارة قبل تأكيد الحجز.'
            : 'Describe the work and compare quotes from local professionals. Agree on the scope, cost and visit time before confirming your booking.'}
        </p>
        <div className="market-actions">
          {access.request && (
            <button
              type="button"
              className="market-request"
              aria-label={ar ? 'اطلب خدمة منزلية' : 'Request a home service'}
              onClick={() => startRequest('General', null, '')}
            >
              <Wrench size={20} aria-hidden />
              {ar ? 'اطلب خدمة' : 'Request a service'}
            </button>
          )}
          {access.join && (
            <button type="button" aria-haspopup="dialog" onClick={() => open('join')}>
              <BriefcaseBusiness size={20} aria-hidden />
              {ar ? 'انضم كمهني' : 'Join as a pro'}
            </button>
          )}
          {access.professional && (
            <Link to="/provider" onClick={() => setIntendedApp('provider')}>
              <BriefcaseBusiness size={20} aria-hidden />
              {ar ? 'قسم المهني' : 'Professional area'}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function Discovery() {
  const ar = useLang().lang === 'ar';
  return (
    <>
      <a href="#services">{ar ? 'الخدمات المنزلية' : 'Home services'}</a>
      <a href="#professionals">{ar ? 'دليل المهنيين' : 'Find professionals'}</a>
      <Link to="/tools">{ar ? 'الحاسبات المنزلية' : 'Useful tools'}</Link>
      <Link to="/guides">{ar ? 'المدوّنة والأدلة' : 'Blog and guides'}</Link>
    </>
  );
}

function Contact({ open }: { open: OpenPanel }) {
  const ar = useLang().lang === 'ar';
  const { email, whatsapp } = publicContacts();
  return (
    <section className="market-contact">
      <h3>{ar ? 'تواصل معنا' : 'Contact us'}</h3>
      <button type="button" aria-haspopup="dialog" onClick={() => open('support')}>
        <Headset size={20} aria-hidden />
        {ar ? 'الدعم والمساعدة' : 'Help and support'}
      </button>
      {email && (
        <a href={'mailto:' + email}>
          <Mail size={20} aria-hidden />
          <bdi dir="ltr">{email}</bdi>
        </a>
      )}
      {whatsapp && (
        <a href={'https://wa.me/' + whatsapp.slice(1)} rel="noreferrer" target="_blank">
          <BrandIcon name="WhatsApp" />
          <bdi dir="ltr">{whatsapp}</bdi>
        </a>
      )}
      <button type="button" aria-haspopup="dialog" onClick={() => open('cities')}>
        <MapPin size={20} aria-hidden />
        {ar ? 'مناطق الخدمة في سوريا' : 'Service areas in Syria'}
      </button>
      <nav
        className="market-social"
        aria-label={ar ? 'حسابات بأمرك الاجتماعية' : 'BAmrak social profiles'}
      >
        {socialProfiles.map(({ label, href }) => (
          <a
            key={href}
            href={href}
            title={label}
            aria-label={label}
            target="_blank"
            rel="noreferrer"
          >
            <BrandIcon name={label} />
          </a>
        ))}
      </nav>
    </section>
  );
}

function InstalledLinks({ access }: { access: FooterAccess }) {
  const ar = useLang().lang === 'ar';
  return (
    <>
      <section>
        <h3>{ar ? 'عن بأمرك' : 'About BAmrak'}</h3>
        <Link to="/about">{ar ? 'من نحن' : 'About us'}</Link>
        <Link to="/press">{ar ? 'المركز الإعلامي' : 'Press room'}</Link>
        {(access.professional || access.join) && (
          <Link to="/explore/pro">{ar ? 'مزايا العمل' : 'Professional benefits'}</Link>
        )}
      </section>
      <section>
        <h3>{ar ? 'اكتشف بأمرك' : 'Explore BAmrak'}</h3>
        <Discovery />
      </section>
    </>
  );
}

export function LandingFooter({
  user,
  loading,
}: {
  user: MarketplaceIdentity | null;
  loading: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const access = footerAccess(user, loading);
  const [panel, setPanel] = useState<FooterPanel | null>(null);
  const [light, setLight] = useState(false);
  const themeLabel = light
    ? ar
      ? 'عرض التذييل الداكن'
      : 'Use dark footer'
    : ar
      ? 'عرض التذييل الفاتح'
      : 'Use light footer';

  return (
    <footer className="market-footer" data-light={light} data-testid="app-cards-secondary">
      <Invitation access={access} open={setPanel} />
      <div className="market-links">
        <section className="market-about">
          <h3>
            <a href="#start">
              <img src="/bamrak/mark.svg" width="55" height="55" alt="" />
              {ar ? 'بأمرك' : 'BAmrak'}
            </a>
          </h3>
          <p>
            {ar
              ? 'منصة سورية للخدمات المنزلية. نراجع ملفات المهنيين قبل اعتمادها، ونتابع استفساراتك عن الحجز عبر قسم «المساعدة».'
              : 'BAmrak connects households and professionals in Syria. We review professional profiles before approval and answer booking questions through Help.'}
          </p>
          <button type="button" aria-haspopup="dialog" onClick={() => setPanel('guide')}>
            <ShieldCheck size={20} aria-hidden />
            {ar ? 'دليل الاستخدام المسؤول' : 'Responsible use guide'}
          </button>
        </section>
        {!nativeRuntime && (
          <section className="market-discover">
            <h3>{ar ? 'اكتشف بأمرك' : 'Explore BAmrak'}</h3>
            <Discovery />
          </section>
        )}
        <Contact open={setPanel} />
        {nativeRuntime ? (
          <InstalledLinks access={access} />
        ) : (
          <FooterApps role={access.storeRole} open={setPanel} />
        )}
      </div>
      <div className="market-legal">
        <small>
          © {new Date().getFullYear()}{' '}
          {ar ? 'بأمرك. جميع الحقوق محفوظة.' : 'BAmrak. All rights reserved.'}
        </small>
        <nav aria-label={ar ? 'المعلومات القانونية والتواصل' : 'Legal and contact'}>
          {LEGAL_PAGE_IDS.map((id) => (
            <Link key={id} to={legalPath(id)}>
              {LEGAL_PAGE_TITLES[id][lang]}
            </Link>
          ))}
          {!nativeRuntime && (
            <>
              <Link
                to="/admin"
                data-testid="app-card-admin"
                onClick={() => setIntendedApp('admin')}
              >
                {ar ? 'الإدارة' : 'Administration'}
              </Link>
              <Link to="/staff">{ar ? 'دخول الموظفين' : 'Staff sign-in'}</Link>
              <Link to="/technical/login">
                {ar ? 'دخول الفريق التقني' : 'Technical team sign-in'}
              </Link>
            </>
          )}
          <button type="button" aria-haspopup="dialog" onClick={() => setPanel('more')}>
            {ar ? 'روابط أخرى' : 'More links'}
          </button>
          <button
            className="market-theme"
            type="button"
            aria-label={themeLabel}
            title={themeLabel}
            onClick={() => setLight(!light)}
          >
            {light ? <Moon size={18} aria-hidden /> : <Sun size={18} aria-hidden />}
          </button>
        </nav>
      </div>
      {panel && <FooterDialog panel={panel} access={access} onChange={setPanel} />}
    </footer>
  );
}
