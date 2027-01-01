import { useState, useRef, useEffect, type ReactNode } from 'react';
import { RotateCcw, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  ActivitySection,
  ActivitySummary,
  ActivityQuery,
} from '@homeservicemarketplace/contracts';
import { useAdminRoles } from '../../hooks/admin/useAdminUsers';
import { Modal } from './primitives';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import { roleLabel } from '../admin-directory/user-role-copy';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { activityLabel, areaLabel } from './activity-labels';
import {
  activityOptions,
  filterError,
  searchHint,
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
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Places({
  lang,
  summary,
  value,
  patch,
  compact = false,
}: FieldsProps & { compact?: boolean }) {
  const ar = lang === 'ar';
  return (['city', 'service'] as const).map((key) => {
    const city = key === 'city';
    const label = city ? (ar ? 'المدينة' : 'City') : ar ? 'الخدمة' : 'Service';
    const all = city ? (ar ? 'كل المدن' : 'All cities') : ar ? 'كل الخدمات' : 'All services';
    const options = city ? summary.cities : summary.services;
    const choice = value[key];
    return (
      <Field key={key} label={label}>
        <span className="select">
          <select
            aria-label={label}
            value={choice ?? ''}
            onChange={(e) => patch({ [key]: e.target.value })}
          >
            <option value="">{compact ? all : ar ? 'الكل' : 'All'}</option>
            {choice && !options.some((item) => item.label === choice) && (
              <option value={choice}>{choice}</option>
            )}
            {options.map((item) => (
              <option key={item.label} value={item.label}>
                {item.label}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </span>
      </Field>
    );
  });
}
function Period({
  lang,
  value,
  patch,
  compact = false,
}: Omit<FieldsProps, 'summary'> & { compact?: boolean }) {
  const ar = lang === 'ar';
  return (['from', 'to'] as const).map((key) => {
    const label = key === 'from' ? (ar ? 'من تاريخ' : 'From') : ar ? 'إلى تاريخ' : 'To';
    return (
      <Field key={key} label={ar && compact ? label + ' الإنشاء' : label}>
        <input
          type="date"
          value={value[key] ?? ''}
          onChange={(e) => patch({ [key]: e.target.value })}
        />
      </Field>
    );
  });
}
export function PeriodAndPlace(props: FieldsProps) {
  return (
    <>
      <Places {...props} compact />
      <Period {...props} compact />
    </>
  );
}
type Option = [string, string];
type Fields = {
  lang: ReviewLanguage;
  section: ActivitySection;
  filters: ActivityQuery;
  apply: (value: ActivityQuery) => void;
  summary: ActivitySummary;
};
function Quick({
  label,
  all,
  value,
  options,
  change,
}: {
  label: string;
  all: string;
  value?: string;
  options: Option[];
  change: (value: string) => void;
}) {
  return (
    <span className="select">
      <select aria-label={label} value={value ?? ''} onChange={(e) => change(e.target.value)}>
        <option value="">{all}</option>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      <ChevronDown size={16} />
    </span>
  );
}
function RoleFilter({
  lang,
  value,
  change,
}: {
  lang: ReviewLanguage;
  value?: string;
  change: (role: string) => void;
}) {
  const roles = useAdminRoles();
  const ar = lang === 'ar';
  if (roles.isError)
    return <DirectoryError error={roles.error} isAr={ar} onRetry={() => void roles.refetch()} />;
  return (
    <Quick
      value={value}
      label={ar ? 'الدور' : 'Role'}
      all={ar ? 'كل الأدوار' : 'All roles'}
      change={change}
      options={[
        ...(roles.data?.items ?? []).map((r): Option => [r.name, roleLabel(r.name, ar)]),
        ['customer_provider', ar ? 'عميل ومهني' : 'Customer and provider'],
      ]}
    />
  );
}
function Advanced({
  section,
  lang,
  filters,
  summary,
  apply,
  cancel,
}: Fields & { cancel: () => void }) {
  const [draft, setDraft] = useState(filters);
  const change = (patch: ActivityQuery) => setDraft((prev) => ({ ...prev, ...patch }));
  const ar = lang === 'ar';
  const activity = activityOptions(section, summary.canReadCases, lang);

  const error = filterError(draft, lang);
  return (
    <Modal title={ar ? 'تصفية متقدمة' : 'Advanced filters'} wide onClose={cancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!error) apply(draft);
        }}
      >
        <p className="formsub">
          {areaLabel[section][lang]} ·{' '}
          {ar
            ? 'تُطبّق جميع الشروط معًا على النتائج. التواريخ شاملة بتوقيت دمشق.'
            : 'All conditions apply together. Dates are inclusive in Damascus time.'}
        </p>
        <div className="formgrid">
          <Places lang={lang} value={draft} patch={change} summary={summary} />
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
          {activity.length > 0 && (
            <Field label={ar ? 'نوع النشاط' : 'Activity'}>
              <span className="select">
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
                <ChevronDown size={16} />
              </span>
            </Field>
          )}
          {section === 'users' && (
            <Field label={ar ? 'حقل التاريخ' : 'Date field'}>
              <span className="select">
                <select
                  className="ar-input"
                  value={draft.when ?? 'last'}
                  onChange={(e) =>
                    change({ when: e.target.value === 'joined' ? 'joined' : 'last' })
                  }
                >
                  <option value="last">{ar ? 'آخر نشاط' : 'Last active'}</option>
                  <option value="joined">{ar ? 'تاريخ الانضمام' : 'Date joined'}</option>
                </select>
                <ChevronDown size={16} />
              </span>
            </Field>
          )}
          <h3 className="wide">{ar ? 'الفترة المحددة' : 'Date range'}</h3>
          <Period lang={lang} value={draft} patch={change} />
        </div>

        {error && (
          <p role="alert" className="banner">
            {error}
          </p>
        )}
        <div className="formfoot">
          <button type="button" className="btn plain" onClick={() => apply({})}>
            <RotateCcw size={18} />
            {ar ? 'مسح كل الشروط' : 'Clear all conditions'}
          </button>
          <button type="submit" className="btn primary" disabled={!!error}>
            {ar ? 'تطبيق التصفية' : 'Apply filters'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function ActivityFilters({
  section,
  lang,
  summary,
  filters,
  apply,
  saved,
  lookup,
}: Fields & { saved: ReactNode; lookup: () => void }) {
  const ar = lang === 'ar';
  const hint = searchHint(section, lang);
  const [advanced, setAdvanced] = useState(false);
  const [pending, setPending] = useState<{ base?: string; value: string }>();
  const q = pending && pending.base === filters.q ? pending.value : (filters.q ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function commit(next: ActivityQuery) {
    clearTimeout(timer.current);
    setPending(undefined);
    apply(withoutEmptyFilters({ ...next, page: 1, cursor: undefined }));
    setAdvanced(false);
  }
  function quick(patch: ActivityQuery) {
    commit({ ...filters, q, ...patch });
  }
  function edit(value: string) {
    setPending({ base: filters.q, value });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => quick({ q: value }), 380);
  }
  const chips = Object.entries(filters).filter(
    ([k, v]) =>
      v !== undefined && v !== '' && !['q', 'page', 'cursor', 'limit', 'dir', 'sort'].includes(k),
  );
  const options = (values: string[]): Option[] =>
    values.map((value) => [value, activityLabel(value, lang)]);
  const statuses =
    section === 'requests'
      ? [...statusOptions(section), ...statusOptions('drafts')]
      : statusOptions(section);
  const chat = section === 'chats';
  return (
    <>
      <div className="searchbar">
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            quick({ q });
          }}
        >
          <button type="submit" aria-label={ar ? 'بحث' : 'Search'}>
            <Search size={20} />
          </button>
          <input
            type="search"
            autoComplete="off"
            maxLength={128}
            placeholder={hint}
            aria-label={hint}
            value={q}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            type="button"
            className="shortcut"
            aria-label={ar ? 'بحث برقم الطلب' : 'Look up request'}
            aria-keyshortcuts="Control+k Meta+k"
            onClick={lookup}
          >
            <kbd dir="ltr">Ctrl K</kbd>
          </button>
        </form>
        {section === 'users' && (
          <RoleFilter value={filters.role} lang={lang} change={(role) => quick({ role })} />
        )}
        {section === 'requests' && (
          <Quick
            label={ar ? 'النطاق' : 'Scope'}
            all={ar ? 'كل الطلبات' : 'All requests'}
            value={filters.group}
            options={[
              ['published', ar ? 'المنشورة' : 'Published'],
              ['draft', ar ? 'غير المنشورة' : 'Unpublished'],
            ]}
            change={(group) =>
              quick({ group: group === 'published' || group === 'draft' ? group : undefined })
            }
          />
        )}
        {section === 'cases' && (
          <Quick
            label={ar ? 'الأولوية' : 'Priority'}
            all={ar ? 'كل الأولويات' : 'All priorities'}
            value={filters.priority}
            options={options(['URGENT', 'HIGH', 'MEDIUM', 'LOW'])}
            change={(priority) => quick({ priority })}
          />
        )}
        {section === 'bids' && (
          <Quick
            label={ar ? 'التسعير' : 'Pricing'}
            all={ar ? 'كل طرق التسعير' : 'All pricing'}
            value={filters.unit}
            options={options(['HOURLY', 'FIXED'])}
            change={(unit) =>
              quick({ unit: unit === 'FIXED' || unit === 'HOURLY' ? unit : undefined })
            }
          />
        )}
        <Quick
          label={chat ? (ar ? 'الارتباط' : 'Association') : ar ? 'الحالة' : 'Status'}
          all={
            chat ? (ar ? 'كل المحادثات' : 'All conversations') : ar ? 'كل الحالات' : 'All statuses'
          }
          value={filters.status}
          options={options(statuses)}
          change={(status) => quick({ status })}
        />
        <button
          type="button"
          className="btn secondary"
          aria-haspopup="dialog"
          onClick={() => {
            clearTimeout(timer.current);
            setAdvanced(true);
          }}
        >
          <SlidersHorizontal size={18} />
          {ar ? 'تصفية متقدمة' : 'Advanced filters'}
        </button>
        {saved}
      </div>
      {!!chips.length && (
        <div className="chips">
          {chips.map(([key, value]) => (
            <button
              type="button"
              className="btn chip"
              key={key}
              onClick={() => quick({ [key]: undefined })}
            >
              <X size={15} />
              <span className="sr">{ar ? 'إزالة ' : 'Remove '}</span>
              {filterDescription(key, String(value), lang, section, summary)}
            </button>
          ))}
          <button type="button" className="btn plain" onClick={() => commit({})}>
            {ar ? 'مسح الكل' : 'Clear filters'}
          </button>
        </div>
      )}
      {advanced && (
        <Advanced
          section={section}
          lang={lang}
          filters={{ ...filters, q }}
          apply={commit}
          cancel={() => {
            setAdvanced(false);
            if (q !== (filters.q ?? '')) quick({ q });
          }}
          summary={summary}
        />
      )}
    </>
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
    group: ar ? 'النطاق' : 'Scope',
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
    case 'group':
      content =
        value === 'draft' ? (ar ? 'غير منشورة' : 'Unpublished') : ar ? 'منشورة' : 'Published';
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
      content =
        value === 'customer_provider'
          ? ar
            ? 'عميل ومهني'
            : 'Customer and provider'
          : roleLabel(value, ar);
      break;
  }
  return (
    <>
      {label && label + ' · '}
      <bdi>{content}</bdi>
    </>
  );
}
