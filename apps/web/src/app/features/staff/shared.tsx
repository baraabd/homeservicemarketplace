import * as Dialog from '@radix-ui/react-dialog';
import { AlertCircle, RefreshCw, X, Inbox, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StaffRole } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { nameByRole, permissionName, staffError } from './staff-copy';

export function WorkSheet({
  title,
  subtitle,
  busy,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { dir, lang, darkMode } = useLang();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="staff-overlay" />
        <Dialog.Content
          className={'staff-ui staff-sheet' + (darkMode ? ' staff-dark' : '')}
          dir={dir}
          lang={lang}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement)?.querySelector<HTMLElement>('h2')?.focus();
          }}
        >
          <header className="st-line">
            <div className="st-fill">
              <Dialog.Title tabIndex={-1}>{title}</Dialog.Title>
              <Dialog.Description>{subtitle}</Dialog.Description>
            </div>
            <Dialog.Close
              disabled={busy}
              className="st-btn st-icon"
              aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            >
              <X size={20} />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function StaffRoles({ roles }: { roles: readonly StaffRole[] }) {
  const { lang } = useLang();
  return (
    <div className="st-chips">
      {roles.map((role) => (
        <span className="st-pill" key={role}>
          {nameByRole[role]?.[lang === 'ar' ? 0 : 1] ?? role}
        </span>
      ))}
    </div>
  );
}
export function AccessList({ grants }: { grants: readonly string[] }) {
  const { lang } = useLang();
  return (
    <ul className="st-grants">
      {grants.map((grant) => (
        <li key={grant}>
          {permissionName(grant, lang === 'ar')} <bdi dir="ltr">{grant}</bdi>
        </li>
      ))}
    </ul>
  );
}
export function Refresh({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const ar = useLang().lang === 'ar';
  return (
    <button type="button" className="st-btn" disabled={busy} onClick={onClick}>
      <RefreshCw className={busy ? 'animate-spin' : ''} size={16} />
      {ar ? 'تحديث' : 'Refresh'}
    </button>
  );
}
export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const ar = useLang().lang === 'ar';
  return (
    <div role="alert" className="st-notice st-bad st-line">
      <AlertCircle size={19} />
      <span className="st-fill">{staffError(error, ar)}</span>
      {retry && <Refresh busy={false} onClick={retry} />}
    </div>
  );
}
export function Waiting() {
  return (
    <div className="st-empty" role="status">
      <LoaderCircle className="animate-spin" size={22} />
      {useLang().lang === 'ar' ? 'جارٍ تحميل السجلات…' : 'Loading records…'}
    </div>
  );
}
export function NoRows({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="st-empty">
      <Inbox size={29} />
      {children}
    </div>
  );
}
