import { useId, useState, type ReactNode } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  ListRestart,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  ActivitySection,
  ActivitySummary,
  ActivityQuery,
} from '@homeservicemarketplace/contracts';
import { useAdminRoles } from '../../hooks/admin/useAdminUsers';
import { ReviewBanner } from '../admin-provider-review/components/ReviewPrimitives';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import { roleLabel } from '../admin-directory/user-role-copy';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { activityLabel } from './activity-labels';
import {
  activityOptions,
  filterError,
  searchHint,
  sortOptions,
  statusOptions,
  withoutEmptyFilters,
} from './activity-filters';
import type { SummaryFilters } from './activity-api';

type FieldsProps = {
  lang: ReviewLanguage;
  summary: ActivitySummary;
  value: SummaryFilters;
  patch: (value: SummaryFilters) => void;
};
type FieldProps = { label: string; children: ReactNode };
function Field({ label, children }: FieldProps) {
  return (
    <label className="ad-filter-label">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function PeriodAndPlace({ lang, summary, value, patch }: FieldsProps) {
  const ar = lang === 'ar';
  const id = 'choices-' + useId().replace(/:/g, '');
  return (
    <>
      {(['city', 'service'] as const).map((key) => (
        <Field
          key={key}
          label={key === 'city' ? (ar ? 'المدينة' : 'City') : ar ? 'الخدمة' : 'Service'}
        >
          <input
            className="ar-input"
            type="text"
            maxLength={key === 'city' ? 100 : 128}
            list={id + key}
            placeholder={ar ? 'الكل' : 'All'}
            value={value[key] ?? ''}
            onChange={(e) => patch({ [key]: e.target.value })}
          />
          <datalist id={id + key}>
            {(key === 'city' ? summary.cities : summary.services).map((item) => (
              <option key={item.label} value={item.label} />
            ))}
          </datalist>
        </Field>
      ))}
      {(['from', 'to'] as const).map((key) => (
        <Field
          key={key}
          label={key === 'from' ? (ar ? 'من تاريخ' : 'From') : ar ? 'إلى تاريخ' : 'To'}
        >
          <input
            className="ar-input"
            type="date"
            value={value[key] ?? ''}
            onChange={(e) => patch({ [key]: e.target.value })}
          />
        </Field>
      ))}
    </>
  );
}
function QuickFilter<T extends string>({
  lang,
  label,
  options,
  value,
  apply,
}: {
  lang: ReviewLanguage;
  label: string;
  options: readonly T[];
  value?: T;
  apply: (value: T | undefined) => void;
}) {
  return (
    <Field label={label}>
      <select
        className="ar-input"
        value={value ?? ''}
        onChange={(event) => apply(options.find((option) => option === event.target.value))}
      >
        <option value="">{lang === 'ar' ? 'الكل' : 'All'}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {activityLabel(option, lang)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function RoleFilter({
  lang,
  role,
  change,
}: {
  lang: ReviewLanguage;
  role?: string;
  change: (role: string) => void;
}) {
  const roles = useAdminRoles();
  const ar = lang === 'ar';
  if (roles.isError)
    return <DirectoryError error={roles.error} isAr={ar} onRetry={() => void roles.refetch()} />;
  return (
    <Field label={ar ? 'الدور' : 'Role'}>
      <select className="ar-input" value={role ?? ''} onChange={(e) => change(e.target.value)}>
        <option value="">{ar ? 'كل الأدوار' : 'All roles'}</option>
        {roles.data?.items.map((r) => (
          <option key={r.id} value={r.name}>
            {roleLabel(r.name, ar)}
          </option>
        ))}
      </select>
    </Field>
  );
}

type FiltersProps = {
  lang: ReviewLanguage;
  section: ActivitySection;
  summary: ActivitySummary;
  filters: ActivityQuery;
  apply: (filters: ActivityQuery) => void;
  acceptedOnly?: boolean;
  saved: ReactNode;
};

export function ActivityFilters({
  lang,
  section,
  summary,
  filters,
  apply,
  acceptedOnly,
  saved,
}: FiltersProps) {
  const ar = lang === 'ar';
  const [draft, setDraft] = useState(filters);
  const [advanced, setAdvanced] = useState(false);
  const id = useId();
  const error = filterError(draft, lang);
  const statuses = statusOptions(section);
  const activity = activityOptions(section, summary.canReadCases, lang);
  const sortBy = sortOptions(section, lang);
  const hint = searchHint(section, lang);
  const change = (patch: ActivityQuery) => setDraft({ ...draft, ...patch });
  const submit = (query: ActivityQuery) => {
    if (filterError(query, lang)) return;
    apply(withoutEmptyFilters({ ...query, page: 1 }));
  };
  function quick(patch: ActivityQuery) {
    change(patch);
    submit({ ...draft, ...patch });
  }
  const active = Object.entries(filters).filter(([k, v]) => k !== 'page' && v !== undefined);
  return (
    <form
      className="activity-filters"
      autoComplete="off"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submit(draft);
      }}
    >
      <div className="activity-quick">
        <div className="activity-search">
          <Search size={18} aria-hidden />
          <input
            type="search"
            className="ar-input"
            maxLength={128}
            placeholder={hint}
            aria-label={hint}
            value={draft.q ?? ''}
            onChange={(e) => change({ q: e.target.value })}
          />
        </div>
        {section === 'users' && (
          <RoleFilter role={draft.role} lang={lang} change={(role) => quick({ role })} />
        )}
        {section === 'cases' && (
          <QuickFilter
            lang={lang}
            label={ar ? 'الأولوية' : 'Priority'}
            value={draft.priority}
            options={['URGENT', 'HIGH', 'MEDIUM', 'LOW']}
            apply={(priority) => quick({ priority })}
          />
        )}
        {section === 'bids' && (
          <QuickFilter
            lang={lang}
            label={ar ? 'التسعير' : 'Pricing'}
            value={draft.unit}
            options={['FIXED', 'HOURLY'] as const}
            apply={(unit) => quick({ unit })}
          />
        )}
        {!acceptedOnly && (
          <QuickFilter
            lang={lang}
            label={
              section === 'chats' ? (ar ? 'الارتباط' : 'Association') : ar ? 'الحالة' : 'Status'
            }
            value={draft.status}
            options={statuses}
            apply={(status) => quick({ status })}
          />
        )}
        <button
          className="ar-button"
          type="button"
          aria-controls={id}
          aria-expanded={advanced}
          onClick={() => setAdvanced(!advanced)}
        >
          <SlidersHorizontal size={17} aria-hidden />
          {ar ? 'تصفية متقدمة' : 'Advanced filters'}
        </button>
        <button type="submit" className="ar-button activity-primary">
          {ar ? 'بحث' : 'Search'}
        </button>
        {saved}
      </div>
      <div hidden={!advanced} id={id}>
        <div className="activity-advanced">
          {section === 'users' && (
            <Field label={ar ? 'تاريخ التصفية' : 'Date field'}>
              <select
                className="ar-input"
                value={draft.when ?? 'last'}
                onChange={(e) => change({ when: e.target.value === 'joined' ? 'joined' : 'last' })}
              >
                <option value="last">{ar ? 'آخر نشاط' : 'Last active'}</option>
                <option value="joined">{ar ? 'إنشاء الحساب' : 'Date joined'}</option>
              </select>
            </Field>
          )}
          <PeriodAndPlace lang={lang} summary={summary} value={draft} patch={change} />
          {activity.length > 0 && (
            <Field label={ar ? 'نوع النشاط' : 'Activity'}>
              <select
                className="ar-input"
                value={draft.activity ?? ''}
                onChange={(e) =>
                  change({ activity: activity.find(([key]) => key === e.target.value)?.[0] })
                }
              >
                <option value="">{ar ? 'الكل' : 'All'}</option>
                {activity.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {section !== 'users' && (
            <Field label={ar ? 'العميل' : 'Customer'}>
              <input
                className="ar-input"
                maxLength={128}
                value={draft.owner ?? ''}
                onChange={(e) => change({ owner: e.target.value })}
                placeholder={ar ? 'الاسم أو المعرّف' : 'Name or ID'}
              />
            </Field>
          )}
          {section !== 'users' && section !== 'drafts' && (
            <Field label={ar ? 'المهني' : 'Provider'}>
              <input
                className="ar-input"
                maxLength={128}
                value={draft.pro ?? ''}
                onChange={(e) => change({ pro: e.target.value })}
                placeholder={ar ? 'الاسم أو المعرّف' : 'Name or ID'}
              />
            </Field>
          )}
          {section === 'bids' && (
            <>
              {(['min', 'max'] as const).map((key) => (
                <Field
                  key={key}
                  label={
                    key === 'min'
                      ? ar
                        ? 'أقل مبلغ'
                        : 'Minimum amount'
                      : ar
                        ? 'أعلى مبلغ'
                        : 'Maximum amount'
                  }
                >
                  <input
                    type="number"
                    min={0}
                    max={2147483647}
                    step="any"
                    inputMode="decimal"
                    className="ar-input"
                    value={draft[key] ?? ''}
                    onChange={(e) =>
                      change({ [key]: e.target.value === '' ? undefined : e.target.valueAsNumber })
                    }
                  />
                </Field>
              ))}
            </>
          )}
          <Field label={ar ? 'ترتيب حسب' : 'Sort by'}>
            <select
              className="ar-input"
              value={draft.sort ?? 'date'}
              onChange={(e) =>
                change({ sort: sortBy.find((option) => option.key === e.target.value)?.key })
              }
            >
              {sortBy.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <button
            className="ar-button"
            type="button"
            onClick={() => change({ dir: draft.dir === 'asc' ? 'desc' : 'asc' })}
          >
            {draft.dir === 'asc' ? (
              <ArrowUpWideNarrow size={17} aria-hidden />
            ) : (
              <ArrowDownWideNarrow size={17} aria-hidden />
            )}
            {draft.dir === 'asc' ? (ar ? 'تصاعدي' : 'Ascending') : ar ? 'تنازلي' : 'Descending'}
          </button>
        </div>
        <div className="activity-form-actions">
          <p className="ar-muted">
            {ar ? 'التواريخ شاملة بتوقيت دمشق.' : 'Dates are inclusive, Damascus time.'}
          </p>
          <button type="submit" className="ar-button ar-button-primary">
            {ar ? 'تطبيق التصفية' : 'Apply filters'}
          </button>
        </div>
      </div>
      {error && (
        <ReviewBanner tone="danger" role="alert">
          {error}
        </ReviewBanner>
      )}
      {(active.length > 0 || advanced) && (
        <div className="activity-chips">
          {active.map(([key, value]) => (
            <button
              type="button"
              className="ar-badge activity-chip"
              key={key}
              onClick={() => submit({ ...filters, [key]: undefined })}
            >
              <span className="sr-only">{ar ? 'إزالة' : 'Remove'}</span>
              {filterDescription(key, String(value), lang, section, summary)}
              <X size={15} aria-hidden />
            </button>
          ))}
          <button
            type="button"
            className="ar-button"
            onClick={() => {
              setDraft({});
              apply({});
            }}
          >
            <ListRestart size={16} aria-hidden />
            {ar ? 'مسح الفلاتر' : 'Clear filters'}
          </button>
        </div>
      )}
    </form>
  );
}

function filterDescription(
  key: string,
  value: string,
  lang: ReviewLanguage,
  section: ActivitySection,
  summary: ActivitySummary,
) {
  const ar = lang === 'ar';
  const titles: Record<string, string> = {
    priority: ar ? 'الأولوية' : 'Priority',
    unit: ar ? 'التسعير' : 'Pricing',
    sort: ar ? 'ترتيب حسب' : 'Sort by',
    role: ar ? 'الدور' : 'Role',
    city: ar ? 'المدينة' : 'City',
    service: ar ? 'الخدمة' : 'Service',
    status: ar ? 'الحالة' : 'Status',
    owner: ar ? 'العميل' : 'Customer',
    pro: ar ? 'المهني' : 'Provider',
    from: ar ? 'من' : 'From',
    to: ar ? 'إلى' : 'To',
    min: ar ? 'أقل مبلغ' : 'Min',
    max: ar ? 'أعلى مبلغ' : 'Max',
  };
  const label = titles[key];
  let content = value;
  switch (key) {
    // The full query stays editable in the search box. Avoid repeating
    // contact details on a remove button directly above the matching account.
    case 'q':
      return ar ? 'نص البحث' : 'Search term';
    case 'activity':
      content =
        activityOptions(section, summary.canReadCases, lang).find(([k]) => k === value)?.[1] ??
        value;
      break;
    case 'status':
    case 'unit':
    case 'priority':
      content = activityLabel(value, lang);
      break;
    case 'when':
      content =
        value === 'joined' ? (ar ? 'تاريخ الانضمام' : 'Joined') : ar ? 'آخر نشاط' : 'Last active';
      break;
    case 'role':
      content = roleLabel(value, ar);
      break;
    case 'sort':
      content = sortOptions(section, lang).find((option) => option.key === value)?.label ?? value;
      break;
    case 'dir':
      content = value === 'asc' ? (ar ? 'تصاعدي' : 'Ascending') : ar ? 'تنازلي' : 'Descending';
      break;
  }
  return (
    <>
      {label && label + ' · '}
      <bdi>{content}</bdi>
    </>
  );
}
