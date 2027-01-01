import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type { ReactNode } from 'react';
import { LockKeyhole, Network, SearchX } from 'lucide-react';
import type {
  ActivityJob,
  ActivityQuery,
  ActivityRows,
  ActivitySection,
} from '@homeservicemarketplace/contracts';
import { AccountsTable, type Selection } from '../admin-directory/components/AccountsTable';
import { DirectoryError } from '../admin-directory/components/DirectoryPrimitives';
import { useActivityPage } from './activity-api';
import { areaLabel } from './activity-labels';
import { useActivityNavigation } from './navigation';
import { useDetail } from './detail/detail-data';
import { Amount, Jump, Pending, Person, Stamp, State } from './detail/DetailPrimitives';

type Catalog = Exclude<ActivitySection, 'users'>;
type Column<K extends Catalog> = { label: string; cell: (item: ActivityRows[K]) => ReactNode };
type PageControls = { filters: ActivityQuery; apply: (value: ActivityQuery) => void };

function RequestLink({ item, draft = false }: { item: ActivityJob; draft?: boolean }) {
  const { ar } = useDetail();
  const code =
    !draft && isValidEntityCode(item.publicCode, 'serviceRequest') ? item.publicCode : undefined;
  return (
    <Jump kind={draft ? 'drafts' : 'requests'} id={code ?? item.id} variant="activity-record-link">
      <strong>{item.service || (ar ? 'خدمة غير محدّدة' : 'Unspecified service')}</strong>
      {code && <bdi dir="ltr">{code}</bdi>}
    </Jump>
  );
}

function columns(ar: boolean): { [K in Catalog]: Column<K>[] } {
  const customer = ar ? 'العميل' : 'Customer';
  const provider = ar ? 'المهني' : 'Provider';
  const request = ar ? 'الطلب' : 'Request';
  const date = ar ? 'التاريخ' : 'Date';
  const status = ar ? 'الحالة' : 'Status';
  return {
    requests: [
      { label: request, cell: (r) => <RequestLink item={r} /> },
      { label: customer, cell: (r) => <Person person={r.client} /> },
      { label: ar ? 'المدينة' : 'City', cell: (r) => r.city ?? '—' },
      {
        label: ar ? 'العروض' : 'Bids',
        cell: (r) => (
          <Jump
            kind="requests"
            id={isValidEntityCode(r.publicCode, 'serviceRequest') ? r.publicCode : r.id}
            variant="activity-inline"
          >
            {r.bidCount}
          </Jump>
        ),
      },
      {
        label: ar ? 'المهني المختار' : 'Selected provider',
        cell: (r) => (r.winner ? <Person person={r.winner.provider} /> : '—'),
      },
      { label: status, cell: (r) => <State value={r.status} /> },
      { label: date, cell: (r) => <Stamp date={r.createdAt} /> },
      {
        label: ar ? 'الخريطة' : 'Map',
        cell: (r) => (
          <Jump
            kind="map"
            id={isValidEntityCode(r.publicCode, 'serviceRequest') ? r.publicCode : r.id}
          >
            <Network size={16} aria-hidden />
            {ar ? 'الخريطة' : 'Map'}
          </Jump>
        ),
      },
    ],
    drafts: [
      { label: ar ? 'المسودة' : 'Draft', cell: (r) => <RequestLink item={r} draft /> },
      { label: customer, cell: (r) => <Person person={r.client} /> },
      { label: ar ? 'المدينة' : 'City', cell: (r) => r.city ?? '—' },
      { label: status, cell: (r) => <State value={r.status} /> },
      { label: ar ? 'آخر تعديل' : 'Last edit', cell: (r) => <Stamp date={r.updatedAt} /> },
    ],
    bids: [
      {
        label: ar ? 'العرض' : 'Bid',
        cell: (b) => (
          <Jump kind="bids" id={b.id} variant="activity-record-link">
            <strong>
              <Amount bid={b} />
            </strong>
          </Jump>
        ),
      },
      { label: provider, cell: (b) => <Person person={b.provider} /> },
      { label: request, cell: (b) => <RequestLink item={b.request} /> },
      { label: customer, cell: (b) => <Person person={b.request.client} /> },
      { label: status, cell: (b) => <State value={b.status} /> },
      { label: date, cell: (b) => <Stamp date={b.createdAt} /> },
    ],
    chats: [
      {
        label: ar ? 'المحادثة' : 'Conversation',
        cell: (c) => (
          <Jump kind="chats" id={c.id} variant="activity-record-link">
            <strong>
              <LockKeyhole size={15} aria-hidden /> {ar ? 'فتح المحادثة' : 'Open conversation'}
            </strong>
          </Jump>
        ),
      },
      { label: customer, cell: (c) => <Person person={c.request.client} /> },
      { label: provider, cell: (c) => <Person person={c.provider} /> },
      { label: request, cell: (c) => <RequestLink item={c.request} /> },
      { label: ar ? 'الرسائل' : 'Messages', cell: (c) => c.messageCount },
      { label: ar ? 'الارتباط' : 'Association', cell: (c) => <State value={c.association} /> },
      {
        label: ar ? 'آخر رسالة' : 'Last message',
        cell: (c) => (c.lastMessageAt ? <Stamp date={c.lastMessageAt} /> : '—'),
      },
    ],
    cases: [
      {
        label: ar ? 'النزاع' : 'Dispute',
        cell: (d) => (
          <Jump kind="cases" id={d.id} variant="activity-record-link">
            <strong>{d.reason || (ar ? 'ملف النزاع' : 'Dispute')}</strong>
          </Jump>
        ),
      },
      { label: request, cell: (d) => <RequestLink item={d.request} /> },
      { label: customer, cell: (d) => <Person person={d.request.client} /> },
      { label: provider, cell: (d) => <Person person={d.provider} /> },
      { label: ar ? 'الأولوية' : 'Priority', cell: (d) => <State value={d.priority} /> },
      { label: status, cell: (d) => <State value={d.status} /> },
      { label: date, cell: (d) => <Stamp date={d.createdAt} /> },
    ],
  };
}

function CatalogTable<K extends Catalog>({
  section,
  items,
}: {
  section: K;
  items: ActivityRows[K][];
}) {
  const { ar, lang } = useDetail();
  const { open } = useActivityNavigation();
  const fields: Column<K>[] = columns(ar)[section];
  return (
    <div
      className="activity-table"
      role="region"
      aria-label={areaLabel[section][lang]}
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            {fields.map(({ label }) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr
              key={row.id}
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  !event.target.closest('button,a') &&
                  !window.getSelection()?.toString()
                )
                  open(
                    section,
                    section === 'requests' &&
                      'publicCode' in row &&
                      isValidEntityCode(row.publicCode, 'serviceRequest')
                      ? row.publicCode
                      : row.id,
                  );
              }}
            >
              {fields.map(({ label, cell }) => (
                <td key={label}>
                  <span className="activity-cell-label" aria-hidden>
                    {label}
                  </span>
                  {cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PagedRecords<K extends ActivitySection>({
  section,
  filters,
  apply,
  children,
}: { section: K; children: (items: ActivityRows[K][]) => ReactNode } & PageControls) {
  const { ar, lang } = useDetail();
  const source = useActivityPage(section, filters);
  if (source.isError)
    return <DirectoryError isAr={ar} error={source.error} onRetry={() => void source.refetch()} />;
  if (!source.isSuccess)
    return (
      <div className="p-5">
        <Pending />
      </div>
    );
  const { items, page, total, limit } = source.data;
  const pages = Math.max(1, Math.ceil(total / limit));
  const previous = Math.min(page - 1, pages);
  const change = (page: number) => apply({ ...filters, page });
  return (
    <div aria-busy={source.isFetching}>
      {items.length > 0 ? (
        children(items)
      ) : (
        <div className="ad-empty" role="status">
          <SearchX size={29} aria-hidden />
          {ar ? 'لا توجد سجلات مطابقة.' : 'No matching records.'}
        </div>
      )}
      <nav className="activity-pager" aria-label={ar ? 'صفحات النتائج' : 'Result pages'}>
        <span role="status">
          {ar ? 'عدد النتائج' : 'Results'} · {total.toLocaleString(lang)}
        </span>
        <div>
          <button
            type="button"
            className="ar-button"
            disabled={source.isFetching || page <= 1}
            onClick={() => change(previous)}
          >
            {ar ? 'السابق' : 'Previous'}
          </button>
          <bdi dir="ltr">
            {page} / {pages}
          </bdi>
          <button
            type="button"
            className="ar-button"
            disabled={source.isFetching || page >= pages}
            onClick={() => change(page + 1)}
          >
            {ar ? 'التالي' : 'Next'}
          </button>
        </div>
      </nav>
    </div>
  );
}

export function ActivityRecords({
  section,
  filters,
  apply,
  onOpen,
}: { section: ActivitySection; onOpen: (selection: Selection) => void } & PageControls) {
  const { lang } = useDetail();
  const { open } = useActivityNavigation();
  return section === 'users' ? (
    <PagedRecords section="users" filters={filters} apply={apply}>
      {(items) => (
        <AccountsTable
          items={items}
          lang={lang}
          onProfile={(id, tab) => open('users', id, tab)}
          onOpen={onOpen}
        />
      )}
    </PagedRecords>
  ) : (
    <PagedRecords section={section} filters={filters} apply={apply}>
      {(items) => <CatalogTable section={section} items={items} />}
    </PagedRecords>
  );
}
