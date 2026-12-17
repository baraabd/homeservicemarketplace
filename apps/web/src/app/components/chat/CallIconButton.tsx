import { Loader2, Phone, PhoneOff } from 'lucide-react';

interface CallIconButtonProps {
  testId: string;
  label: string;
  note: string;
  noteId?: string;
  onCall: () => void;
  disabled: boolean;
  loading?: boolean;
}

export function CallIconButton({
  testId,
  label,
  note,
  noteId,
  onCall,
  disabled,
  loading,
}: CallIconButtonProps) {
  const Icon = loading ? Loader2 : disabled ? PhoneOff : Phone;
  return (
    <button
      type="button"
      disabled={disabled || loading}
      aria-busy={loading}
      onClick={onCall}
      aria-label={label}
      aria-describedby={noteId}
      title={note}
      data-testid={testId}
      className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-800 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 dark:bg-teal-900 dark:text-teal-100 dark:disabled:bg-slate-700 dark:disabled:text-slate-300"
    >
      <Icon
        size={18}
        aria-hidden="true"
        className={loading ? 'motion-safe:animate-spin' : undefined}
      />
    </button>
  );
}
