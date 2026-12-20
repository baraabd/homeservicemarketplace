import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import '../../features/admin-provider-review/admin-review.css';
import './admin-section-nav.css';

type SectionDestination = {
  id: string;
  to: string;
  label: string;
  icon: LucideIcon;
  state?: unknown;
};

/** Real links retain browser history, keyboard navigation and deep links. */
export function AdminSectionNav({
  label,
  activeId,
  items,
}: {
  label: string;
  activeId: string;
  items: readonly SectionDestination[];
}) {
  const { dir, darkMode } = useLang();
  return (
    <nav
      dir={dir}
      className={`admin-review admin-section-nav${darkMode ? ' dark' : ''}`}
      aria-label={label}
    >
      {items.map(({ id, to, label: title, icon: Icon, state }) => (
        <Link
          key={id}
          to={to}
          state={state}
          data-testid={`section-nav-${id}`}
          aria-current={activeId === id ? 'page' : undefined}
        >
          <Icon aria-hidden size={19} />
          <span>{title}</span>
        </Link>
      ))}
    </nav>
  );
}
