import { Link } from 'react-router';
import { useAuth } from '../../lib/auth-provider';
import { setIntendedApp, type IntendedApp } from '../../lib/intended-app';
import { useLang } from '../i18n/LanguageContext';
import { Calculator, House, BriefcaseBusiness, LayoutGrid } from 'lucide-react';
import { marketplaceEntry } from '../features/landing/app-entry';

export function AppLinks({ current }: { current?: IntendedApp }) {
  const { user } = useAuth();
  const ar = useLang().lang === 'ar';
  const { customer, professional, canApply } = marketplaceEntry(user);
  const style =
    'inline-flex items-center gap-2 min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-bold text-slate-800 hover:bg-amber-100';
  return (
    <nav className="flex flex-wrap gap-2 p-3" aria-label={ar ? 'التنقل في بأمرك' : 'Switch roles'}>
      {current !== 'provider' && (professional || canApply) && (
        <Link
          className={style}
          data-testid="profile-open-provider"
          to="/provider"
          onClick={() => setIntendedApp('provider')}
        >
          <BriefcaseBusiness size={17} aria-hidden />
          {canApply
            ? ar
              ? 'انضم كمهني بنفس الحساب'
              : 'Become a professional with this account'
            : ar
              ? 'التبديل إلى المهني'
              : 'Switch to professional'}
        </Link>
      )}
      {current !== 'seeker' && customer && (
        <Link
          className={style}
          data-testid="profile-open-customer"
          to="/home"
          onClick={() => setIntendedApp('seeker')}
        >
          <House size={17} aria-hidden />
          {ar ? 'التبديل إلى العميل' : 'Switch to customer'}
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
