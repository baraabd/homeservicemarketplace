import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../i18n/LanguageContext';

// ─── Types ────────────────────────────────────────────────────────────────────
export type SnackbarVariant = 'offline' | 'success' | 'error' | 'info';

export interface SnackbarProps {
  visible: boolean;
  /** Distinguishes successive notices even when their message is identical. */
  notificationId?: string;
  variant?: SnackbarVariant;
  message: string;
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  duration?: number; // ms — 0 = persist
}

const CONFIG: Record<SnackbarVariant, { bg: string; iconBg: string; icon: React.ReactNode }> = {
  offline: {
    bg: 'bg-slate-900',
    iconBg: 'bg-amber-500/20',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#F59E0B"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="1" y1="1" x2="23" y2="23" />
        <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
        <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
        <path d="M10.71 5.05A16 16 0 0 1 22.56 9" />
        <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
        <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
        <circle cx="12" cy="20" r="1" fill="#F59E0B" stroke="none" />
      </svg>
    ),
  },
  success: {
    bg: 'bg-green-800',
    iconBg: 'bg-white/20',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    ),
  },
  error: {
    bg: 'bg-red-600',
    iconBg: 'bg-white/20',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="15" y1="9" x2="9" y2="15" />
        <line x1="9" y1="9" x2="15" y2="15" />
      </svg>
    ),
  },
  info: {
    bg: 'bg-blue-600',
    iconBg: 'bg-white/20',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="16" x2="12" y2="12" />
        <circle cx="12" cy="8" r="0.5" fill="white" stroke="none" />
      </svg>
    ),
  },
};

export function Snackbar({
  visible,
  notificationId,
  variant = 'offline',
  message,
  action,
  onDismiss,
  duration = 4000,
}: SnackbarProps) {
  const { lang } = useLang();
  const [rendered, setRendered] = useState(false);
  const [show, setShow] = useState(false);
  const onDismissRef = useRef(onDismiss);
  const dismissRef = useRef<(() => void) | null>(null);

  // Inline callbacks may change on unrelated parent renders. Keep the latest
  // callback without extending the current notice's lifetime.
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  // One notice owns its entrance frames, expiry and exit delay. Replacing it,
  // hiding it or unmounting must revoke all of that notice's pending work.
  useEffect(() => {
    let active = true;
    let firstFrame: number | undefined;
    let secondFrame: number | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;

    const cancelEntrance = () => {
      if (firstFrame !== undefined) cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
    };
    const dismiss = () => {
      if (!active || exitTimer !== undefined) return;
      cancelEntrance();
      clearTimeout(expiryTimer);
      setShow(false);
      exitTimer = setTimeout(() => {
        if (!active) return;
        setRendered(false);
        onDismissRef.current?.();
      }, 320);
    };
    dismissRef.current = visible ? dismiss : null;

    if (visible) {
      setRendered(true);
      setShow(false);
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          if (active) setShow(true);
        });
      });
      if (duration > 0) expiryTimer = setTimeout(dismiss, duration);
    } else {
      setShow(false);
      exitTimer = setTimeout(() => {
        if (active) setRendered(false);
      }, 320);
    }

    return () => {
      active = false;
      cancelEntrance();
      clearTimeout(expiryTimer);
      clearTimeout(exitTimer);
      dismissRef.current = null;
    };
  }, [visible, duration, notificationId]);

  if (!rendered) return null;

  const cfg = CONFIG[variant];

  const handleDismiss = () => {
    dismissRef.current?.();
  };

  return (
    <div
      className="fixed z-[200] flex justify-center pointer-events-none"
      style={{
        left: 'calc(1rem + var(--safe-left, 0px))',
        right: 'calc(1rem + var(--safe-right, 0px))',
        bottom: 'calc(6rem + var(--safe-bottom, 0px))',
      }}
    >
      <div
        className={[
          'pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl w-full max-w-sm',
          cfg.bg,
          // Keep the text and its backing opaque even during entrance and exit.
          'motion-safe:transition-transform motion-safe:duration-300',
          show ? 'translate-y-0' : 'motion-safe:translate-y-4',
        ].join(' ')}
      >
        {/* Icon */}
        <div
          className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${cfg.iconBg}`}
        >
          {cfg.icon}
        </div>

        {/* Message */}
        <p
          role="status"
          className="flex-1 text-white"
          style={{ fontSize: '13px', fontWeight: 500, lineHeight: '1.4' }}
        >
          {message}
        </p>

        {/* Action */}
        {action && (
          <button
            onClick={action.onClick}
            className="text-amber-400 flex-shrink-0 hover:text-amber-300 active:scale-95 transition-all"
            style={{ fontSize: '12px', fontWeight: 700 }}
          >
            {action.label}
          </button>
        )}

        {/* Dismiss */}
        {onDismiss && (
          <button
            type="button"
            aria-label={lang === 'ar' ? 'إغلاق الإشعار' : 'Dismiss notification'}
            onClick={handleDismiss}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 bg-clip-content p-2.5 hover:bg-white/20 active:scale-90 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="white"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
