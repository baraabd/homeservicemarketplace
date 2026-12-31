import { QRCodeSVG } from 'qrcode.react';
import { useQuery } from '@tanstack/react-query';
import type { ProviderDirectoryCardResponse } from '@homeservicemarketplace/contracts';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { publicDirectoryPath } from './directory-paths';
import { useLang } from '../../i18n/LanguageContext';

export function ProviderDirectoryCard() {
  const { lang } = useLang();
  const { user } = useAuth();
  const ar = lang === 'ar';
  const query = useQuery({
    queryKey: ['provider', 'directory-card', user?.id],
    queryFn: async ({ signal }) =>
      (await api.get<ProviderDirectoryCardResponse>('/v1/me/directory/card', { signal })).data,
    refetchInterval: 60000,
  });
  if (query.isPending) return <p role="status">{ar ? 'جارٍ تحميل البطاقة…' : 'Loading card…'}</p>;
  if (query.isError)
    return (
      <button type="button" className="ap-button" onClick={() => void query.refetch()}>
        {ar ? 'إعادة تحميل البطاقة' : 'Retry directory card'}
      </button>
    );
  if (!query.data.handle)
    return (
      <p>
        {ar
          ? 'تظهر بطاقة الدليل بعد اعتماد هويتك وخدماتك وتفعيل صلاحية العمل.'
          : 'Your directory card requires verified identity, approved services and work access.'}
      </p>
    );
  const path = publicDirectoryPath + '/' + query.data.handle;
  return (
    <section className="ap-card ap-row">
      <div>
        <h2>{ar ? 'بطاقة مهنتي' : 'My directory card'}</h2>
        <p>
          {ar
            ? 'امسح الرمز لعرض ملفك كما يراه العملاء.'
            : 'Scan to open your customer-facing profile.'}
        </p>
        <Link to={path} className="ap-button">
          {ar ? 'عرض ملفي في الدليل' : 'View my profile'}
        </Link>
      </div>
      <QRCodeSVG
        value={new URL(path, window.location.origin).href}
        size={160}
        marginSize={4}
        title={ar ? 'رمز ملفي في الدليل' : 'My directory profile QR code'}
      />
    </section>
  );
}
