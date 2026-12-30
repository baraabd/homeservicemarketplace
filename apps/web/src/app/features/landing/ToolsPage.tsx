import { AppLinks } from '../../components/AppLinks';
import { useLang } from '../../i18n/LanguageContext';
import Tools from './Tools';
import './landing.css';
import './discovery.css';

export default function ToolsPage() {
  const { lang, dir } = useLang();
  return (
    <main dir={dir} lang={lang} className="bm">
      <div className="mx-auto max-w-3xl p-4">
        <AppLinks />
        <section className="bm-tools">
          <h1 className="text-2xl font-extrabold">
            {lang === 'ar' ? 'أدوات مفيدة' : 'Useful tools'}
          </h1>
          <Tools />
        </section>
      </div>
    </main>
  );
}
