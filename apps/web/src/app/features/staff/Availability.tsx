import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Headphones } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import { Failure } from './shared';
import { workCommand } from './staff-api';

// Renew only while this opt-in workspace is in the foreground. An abandoned
// tab cannot maintain availability indefinitely. The API expires the lease.
export function Availability({
  available,
  onChange,
}: {
  available: boolean;
  onChange: () => void;
}) {
  const ar = useLang().lang === 'ar';
  const [optedIn, setOptedIn] = useState(false);
  const { isPending, isError, error, mutate } = useMutation({
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    mutationFn: (value: boolean) =>
      workCommand({ action: 'availability', data: { available: value } }),
    onSuccess: (_, value) => {
      setOptedIn(value);
      onChange();
    },
    onError: () => setOptedIn(false),
  });
  useEffect(() => {
    if (!optedIn || isPending) return;
    function heartbeat() {
      if (document.visibilityState === 'visible') mutate(true);
    }
    const timer = window.setInterval(heartbeat, 45_000);
    document.addEventListener('visibilitychange', heartbeat);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', heartbeat);
    };
  }, [optedIn, isPending, mutate]);
  return (
    <div className="st-stack">
      <div className="st-line st-note">
        <Headphones size={22} />
        <div className="st-fill">
          <b>{ar ? 'استقبال تذاكر جديدة' : 'Accept new tickets'}</b>
          <p>
            {ar
              ? 'أبقِ صفحة الدعم مفتوحة لاستمرار التوزيع التلقائي.'
              : 'Keep the support queue open to remain available for automatic assignment.'}
          </p>
        </div>
        <button
          type="button"
          className="st-btn"
          role="switch"
          aria-label={ar ? 'استقبال تذاكر جديدة' : 'Accept new tickets'}
          aria-checked={available}
          disabled={isPending}
          onClick={() => mutate(!available)}
        >
          {available ? (ar ? 'متاح الآن' : 'Available') : ar ? 'غير متاح' : 'Unavailable'}
        </button>
      </div>
      {isError && <Failure error={error} />}
    </div>
  );
}
