import { Link } from 'react-router';
import { useAuth } from '../../lib/auth-provider';
import { setIntendedApp, type IntendedApp } from '../../lib/intended-app';
import { useLang } from '../i18n/LanguageContext';
import { Calculator, House, BriefcaseBusiness, LayoutGrid } from 'lucide-react';

export function AppLinks({ current }: { current?: IntendedApp }) {
  const { user } = useAuth();
  const ar = useLang().lang === 'ar';
  const roles = user?.roles ?? [];
  const style =
    'inline-flex items-center gap-2 min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-bold text-slate-800 hover:bg-amber-100';
  return (
    <nav
      className="flex flex-wrap gap-2 p-3"
      aria-label={ar ? 'التنقل بين التطبيقات' : 'Switch apps'}
    >
      {current !== 'provider' && roles.includes('provider') && (
        <Link className={style} to="/provider" onClick={() => setIntendedApp('provider')}>
          <BriefcaseBusiness size={17} />
          {ar ? 'تطبيق المهني' : 'Professional app'}
        </Link>
      )}
      {current !== 'seeker' && roles.includes('customer') && !user?.customerRoleRevoked && (
        <Link className={style} to="/home" onClick={() => setIntendedApp('seeker')}>
          <House size={17} />
          {ar ? 'تطبيق العميل' : 'Customer app'}
        </Link>
      )}
      <Link className={style} to="/select">
        <LayoutGrid size={17} />
        {ar ? 'الرئيسية' : 'Marketplace'}
      </Link>
      {current && (
        <Link className={style} to="/tools">
          <Calculator size={17} />
          {ar ? 'أدوات مفيدة' : 'Useful tools'}
        </Link>
      )}
    </nav>
  );
}
