import { ArrowRight, MapPin } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { setIntendedApp } from '../../../lib/intended-app';
import { authLink } from '../explore/auth-link';
import { serviceExample, serviceLabel } from './service-examples';

interface Props {
  ar: boolean;
  services: Service[];
  selected?: Service;
  onSelect: (service: Service) => void;
  signedIn: boolean;
  loading: boolean;
}

export function ProfessionalIntro({ ar, services, selected, onSelect, signedIn, loading }: Props) {
  const [city, setCity] = useState('');
  return (
    <div className="bm-trade">
      <div className="bm-trade-fields">
        <label>
          {ar ? 'مهنتك' : 'Your trade'}
          <select
            value={selected?.id ?? ''}
            disabled={!services.length}
            onChange={(e) => {
              const item = services.find((s) => s.id === e.target.value);
              if (item) onSelect(item);
            }}
          >
            <option value="" disabled>
              {ar ? 'اختر خدمة' : 'Choose a service'}
            </option>
            {services.map((item) => (
              <option key={item.id} value={item.id}>
                {serviceLabel(item, ar)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ar ? 'مدينة العمل' : 'Work city'}
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            maxLength={60}
            placeholder={ar ? 'مثلاً، حلب' : 'e.g. Aleppo'}
            autoComplete="off"
          />
        </label>
      </div>
      {selected && (
        <div className="bm-example" aria-live="polite">
          <small>
            {ar ? 'مثال توضيحي لطلب' : 'Sample request'}
            {city.trim() && (
              <>
                <MapPin size={14} aria-hidden />
                <bdi>{city.trim()}</bdi>
              </>
            )}
          </small>
          <strong>{serviceExample(selected, ar)}</strong>
        </div>
      )}
      {!loading && (
        <div className="bm-pro-actions">
          <Link
            className="bm-button"
            {...(signedIn
              ? { to: '/provider', onClick: () => setIntendedApp('provider') }
              : authLink('provider', '/signup'))}
          >
            {signedIn
              ? ar
                ? 'افتح تطبيق المهني'
                : 'Open professional app'
              : ar
                ? 'انضم كمهني'
                : 'Join as a professional'}
            <ArrowRight size={18} className="bm-arrow" aria-hidden />
          </Link>
          {!signedIn && (
            <Link to="/explore/pro" onClick={() => setIntendedApp('provider')}>
              {ar ? 'كيف أبدأ؟' : 'How do I start?'}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
