import { LoaderCircle, MessageCircle } from 'lucide-react';
import type { Lang } from '../../i18n/translations';

export interface BidMessageProps {
  name: string;
  lang: Lang;
  onMessage?: () => void;
  openingMessage?: boolean;
  openingCall?: boolean;
}

export function BidMessageButton({
  name,
  lang,
  onMessage,
  openingMessage,
  openingCall,
}: BidMessageProps) {
  if (!onMessage) return null;
  const ar = lang === 'ar';
  const label = ar ? 'مراسلة' : 'Message';
  return (
    <button
      type="button"
      onClick={onMessage}
      aria-label={`${label} ${name}`}
      aria-busy={openingMessage}
      disabled={openingMessage || openingCall}
      className="flex min-h-12 min-w-24 flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
    >
      {openingMessage ? (
        <LoaderCircle aria-hidden size={18} className="motion-safe:animate-spin" />
      ) : (
        <MessageCircle aria-hidden size={18} />
      )}
      {openingMessage ? (ar ? 'جارٍ الفتح…' : 'Opening…') : label}
    </button>
  );
}
