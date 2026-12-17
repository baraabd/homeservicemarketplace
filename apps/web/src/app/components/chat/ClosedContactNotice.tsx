import { LockKeyhole } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';

export function ClosedContactNotice() {
  const { lang } = useLang();
  return (
    <p
      role="status"
      data-testid="booking-contact-closed"
      className="col-span-2 flex items-center gap-2 rounded-2xl bg-slate-50 p-3 text-start text-xs leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-200"
    >
      <LockKeyhole className="shrink-0" size={16} aria-hidden />
      {lang === 'ar'
        ? 'أُغلقت الرسائل والمكالمات لهذا الحجز. يمكنك التواصل مجددًا عند وجود عرض جديد.'
        : 'Messages and calls are closed for this booking. You can get in touch again with a new offer.'}
    </p>
  );
}
