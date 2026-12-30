import { useState } from 'react';
import { TRACKING_CATEGORIES, type TrackingEventItem } from '@homeservicemarketplace/contracts';
import { Braces } from 'lucide-react';
import { useReportText } from './tracking-copy';
import { useFilters } from './tracking-filters';
import { useReport } from './tracking-api';
import { Choice, DataTable, Drawer, Empty, Result, TextFilter } from './elements';

export function Events() {
  const { t, label, stamp } = useReportText();
  const { events, cursor, change, live } = useFilters();
  const query = useReport('events', { ...events, cursor }, live);
  const [selected, setSelected] = useState<TrackingEventItem>();
  return (
    <section className="tr-card tr-stack">
      <h3 className="ar-heading">{t('Event explorer', 'استكشاف الأحداث')}</h3>
      <div className="tr-fields">
        <TextFilter
          title={t('Session ID, user ID or campaign', 'معرّف الجلسة أو المستخدم أو الحملة')}
          value={events.search}
          max={128}
          commit={(search) => change({ search }, true)}
        />
        <Choice
          title={t('Category', 'الفئة')}
          value={events.category}
          options={TRACKING_CATEGORIES}
          onChange={(category) => change({ category })}
        />
        <TextFilter
          title={t('Event code', 'رمز الحدث')}
          value={events.eventName}
          max={64}
          commit={(eventName) => change({ eventName }, true)}
        />
      </div>
      <Result query={query}>
        {({ items, nextCursor }) =>
          !items.length ? (
            <Empty />
          ) : (
            <DataTable
              title={t('Events', 'الأحداث')}
              next={nextCursor}
              columns={[
                t('Event', 'الحدث'),
                t('Time (UTC)', 'الوقت (UTC)'),
                t('Role', 'الدور'),
                t('Platform', 'المنصة'),
                t('Page or step', 'الصفحة أو الخطوة'),
                t('Source / Campaign', 'المصدر / الحملة'),
                t('Session ID', 'معرّف الجلسة'),
              ]}
            >
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button className="tr-action" onClick={() => setSelected(item)}>
                      <Braces aria-hidden size={16} />
                      {label(item.eventName)}
                    </button>
                    <small dir="ltr">{item.eventName}</small>
                  </td>
                  <td>
                    <time dateTime={item.occurredAt}>{stamp(item.occurredAt)}</time>
                  </td>
                  <td>{label(item.role)}</td>
                  <td>{label(item.platform)}</td>
                  <td>
                    {item.stepName ? label(item.stepName) : <bdi>{item.pagePath ?? '—'}</bdi>}
                  </td>
                  <td>
                    <bdi>{item.source ?? '—'}</bdi> / <bdi>{item.campaign ?? '—'}</bdi>
                  </td>
                  <td>
                    <bdi>{item.sessionId ?? '—'}</bdi>
                  </td>
                </tr>
              ))}
            </DataTable>
          )
        }
      </Result>
      {selected && query.isSuccess && (
        <Drawer title={t('Event details', 'تفاصيل الحدث')} close={() => setSelected(undefined)}>
          <h3>{label(selected.eventName)}</h3>
          <pre className="tr-json" tabIndex={0} dir="ltr">
            {JSON.stringify(selected, null, 2)}
          </pre>
        </Drawer>
      )}
    </section>
  );
}
