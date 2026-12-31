import * as Dialog from '@radix-ui/react-dialog';
import { Bookmark, BookmarkPlus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useLang } from '../../i18n/LanguageContext';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import type { ActivitySearch } from './activity-filters';

export type SavedControls = {
  scope: string;
  saved: ActivitySearch[];
  update: (searches: ActivitySearch[]) => void;
};

export function SavedSearches({
  lang,
  filters,
  apply,
  scope,
  saved,
  update,
}: SavedControls & {
  lang: ReviewLanguage;
  filters: ActivityQuery;
  apply: (value: ActivityQuery) => void;
}) {
  const [open, setOpen] = useState(false);
  const { darkMode } = useLang();
  const ar = lang === 'ar';
  const title = ar ? 'البحث المحفوظ' : 'Saved searches';
  const scoped = saved.filter((row) => row.scope === scope);
  const hasFilters = Object.keys(filters).some((key) => key !== 'page');
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger type="button" className="ar-button" title={title} aria-label={title}>
        <Bookmark aria-hidden size={18} />
        {scoped.length > 0 && <span>{scoped.length}</span>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50" />
        <Dialog.Content
          className={(darkMode ? 'dark ' : '') + 'admin-review activity-dialog'}
          dir={ar ? 'rtl' : 'ltr'}
          lang={lang}
        >
          <div className="activity-dialog-header">
            <Dialog.Title className="ar-heading">{title}</Dialog.Title>
            <Dialog.Close className="ar-button" aria-label={ar ? 'إغلاق' : 'Close'}>
              <X size={18} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="ar-muted">
            {ar
              ? 'تُحفظ خيارات البحث المطبّقة لهذا القسم فقط حتى مغادرة إدارة المستخدمين.'
              : 'Applied filters are saved for this section until you leave the user directory.'}
          </Dialog.Description>
          {hasFilters ? (
            <form
              className="ar-stack"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
                if (!name) return;
                const next = { scope, name, filters: { ...filters, page: 1 } };
                update([next, ...saved.filter((row) => row.scope !== scope || row.name !== name)]);
                event.currentTarget.reset();
              }}
            >
              <label className="ad-filter-label">
                <span>{ar ? 'اسم البحث' : 'Search name'}</span>
                <input
                  type="text"
                  name="name"
                  className="ar-input"
                  pattern=".*\S.*"
                  maxLength={54}
                  required
                  autoComplete="off"
                />
              </label>
              <button className="ar-button ar-button-primary" type="submit">
                <BookmarkPlus size={18} aria-hidden />
                {ar ? 'حفظ البحث الحالي' : 'Save applied search'}
              </button>
            </form>
          ) : (
            <p>
              {ar ? 'طبّق شروط البحث أولًا لتتمكن من حفظها.' : 'Apply filters first to save them.'}
            </p>
          )}
          <ul>
            {scoped.map((item) => (
              <li key={item.name} className="activity-dialog-header">
                <button
                  type="button"
                  className="ar-button"
                  onClick={() => {
                    apply(item.filters);
                    setOpen(false);
                  }}
                >
                  {item.name}
                </button>
                <button
                  type="button"
                  className="ar-button"
                  aria-label={(ar ? 'حذف البحث ' : 'Delete search ') + item.name}
                  onClick={() => update(saved.filter((row) => row !== item))}
                >
                  <Trash2 size={17} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
