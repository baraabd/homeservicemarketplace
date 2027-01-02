import { Globe, QrCode } from 'lucide-react';
import { useLang } from '../../../i18n/LanguageContext';
import { storeLinks } from '../app-destinations';
import { BrandIcon } from './BrandIcon';
import type { FooterPanel } from './FooterDialog';
import type { FooterAccess } from './footer-links';

const devices = [
  { store: 'ios', platform: 'iPhone', name: 'App Store' },
  { store: 'android', platform: 'Android', name: 'Google Play' },
] as const;

export function FooterApps({
  role,
  open,
}: {
  role: FooterAccess['storeRole'];
  open: (panel: FooterPanel) => void;
}) {
  const ar = useLang().lang === 'ar';
  const links = storeLinks(role);
  return (
    <section className="market-apps">
      <h3>{ar ? 'تطبيق بأمرك' : 'BAmrak app'}</h3>
      <p>{ar ? 'اختر جهازك لعرض خيارات التطبيق.' : 'Choose your device for app options.'}</p>
      <div className="market-stores" dir="ltr">
        {devices.map(({ store, platform, name }) => {
          const link = links.find((item) => item.store === store);
          const badge = (
            <>
              <BrandIcon name={store} />
              <span>
                <small>{platform}</small>
                {name}
              </span>
            </>
          );
          return link ? (
            <a key={store} href={link.url} onClick={link.onClick}>
              {badge}
            </a>
          ) : (
            <button
              type="button"
              key={store}
              aria-haspopup="dialog"
              aria-label={
                ar
                  ? 'خيارات التطبيق على ' + platform + ' — ' + name
                  : 'Options for ' + platform + ' — ' + name
              }
              onClick={() => open(store)}
            >
              {badge}
            </button>
          );
        })}
      </div>
      <div className="market-web">
        <a href="#apps">
          <Globe size={19} aria-hidden />
          {ar ? 'استخدم نسخة الويب' : 'Use the web app'}
        </a>
        <button
          type="button"
          aria-label={ar ? 'عرض رمز QR لنسخة الويب' : 'Show web QR code'}
          aria-haspopup="dialog"
          onClick={() => open('qr')}
        >
          <QrCode size={22} aria-hidden />
        </button>
      </div>
    </section>
  );
}
