import { Bookmark, BookmarkCheck, BookmarkPlus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Modal } from './primitives';
import { useDetail } from './detail/detail-data';
import { withoutEmptyFilters, type ActivitySearch } from './activity-filters';
import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import type { ActivityArea } from './navigation';
import { areaLabel } from './activity-labels';

export function SavedSearches({
  save,
  scope,
  filters,
  saved,
  apply,
  update,
}: {
  save?: boolean;
  scope: ActivityArea;
  filters: ActivityQuery;
  saved: ActivitySearch[];
  apply: (scope: ActivityArea, filters: ActivityQuery) => void;
  update: (value: ActivitySearch[]) => void;
}) {
  const { lang, ar } = useDetail();
  const [mode, setMode] = useState<'save' | 'list'>();
  const [name, setName] = useState('');
  const label = ar ? 'البحث المحفوظ' : 'Saved searches';
  const add = ar ? 'حفظ البحث الحالي' : 'Save current search';
  const close = () => {
    setMode(undefined);
    setName('');
  };
  const duplicate = saved.some((s) => s.name === name.trim());
  return (
    <>
      {save ? (
        <button
          type="button"
          className="btn only savebtn"
          title={add}
          aria-label={add}
          onClick={() => setMode('save')}
        >
          <BookmarkPlus size={18} />
        </button>
      ) : (
        <button
          type="button"
          className="btn savedbtn"
          aria-label={label}
          onClick={() => setMode('list')}
        >
          <Bookmark size={18} />
          {label}
          {!!saved.length && ' (' + saved.length + ')'}
        </button>
      )}
      {mode && (
        <Modal title={mode === 'save' ? (ar ? 'حفظ البحث' : 'Save search') : label} onClose={close}>
          {mode === 'save' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || duplicate) return;
                update([
                  ...saved,
                  {
                    name: name.trim(),
                    scope,
                    filters: withoutEmptyFilters({
                      ...filters,
                      page: undefined,
                      cursor: undefined,
                    }),
                  },
                ]);
                setName('');
                setMode('list');
              }}
            >
              <label className="field">
                {ar ? 'اسم البحث' : 'Search name'}
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={52}
                  placeholder={ar ? 'مثل طلبات حلب دون عروض' : 'E.g. Unanswered requests'}
                />
              </label>
              <p className="formsub">
                {ar
                  ? 'تُحفظ شروط البحث والترتيب في الذاكرة حتى مغادرة إدارة المستخدمين.'
                  : 'Searches remain in memory until you leave the user directory.'}
              </p>
              {duplicate && (
                <p role="alert">{ar ? 'هذا الاسم مستخدم بالفعل' : 'Name already in use'}</p>
              )}
              <div className="formfoot">
                <button type="button" className="btn" onClick={close}>
                  {ar ? 'إلغاء' : 'Cancel'}
                </button>
                <button type="submit" disabled={!name.trim() || duplicate} className="btn primary">
                  {ar ? 'حفظ' : 'Save applied search'}
                </button>
              </div>
            </form>
          ) : (
            <div className="stored">
              {saved.length ? (
                saved.map((row) => (
                  <div className="between" key={row.name}>
                    <button
                      type="button"
                      aria-label={row.name}
                      className="btn plain"
                      onClick={() => {
                        apply(row.scope, row.filters);
                        close();
                      }}
                    >
                      <BookmarkCheck size={18} />
                      <span className="stack">
                        <b>{row.name}</b>
                        <small>{areaLabel[row.scope][lang]}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn only plain"
                      aria-label={(ar ? 'حذف ' : 'Delete ') + row.name}
                      onClick={() => update(saved.filter((item) => item !== row))}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                ))
              ) : (
                <div className="empty">
                  <span className="stamp gray">
                    <Bookmark />
                  </span>
                  <b>{ar ? 'لا توجد عمليات بحث محفوظة' : 'No saved searches'}</b>
                  <button type="button" className="btn" onClick={() => setMode('save')}>
                    <BookmarkPlus size={18} />
                    {add}
                  </button>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
