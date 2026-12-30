import { useState, type FormEvent } from 'react';
import {
  TRACKING_PAGE_GROUPS,
  TRACKING_SCROLL,
  type TrackingSettings,
} from '@homeservicemarketplace/contracts';
import { useReportText } from './tracking-copy';
import { updateRules, useReport, useReportUpdate } from './tracking-api';
import { Failure, Result } from './elements';

export function Rules({ manage }: { manage: boolean }) {
  const query = useReport('config');
  return (
    <Result query={query}>
      {(data) => (
        <>
          <Editor data={data} manage={manage} />
          <DeliveryStatus health={data.health} />
        </>
      )}
    </Result>
  );
}

function Editor({ data, manage }: { data: TrackingSettings; manage: boolean }) {
  const { t, label, stamp } = useReportText();
  const update = useReportUpdate(updateRules);
  const [invalid, setInvalid] = useState(false);
  const numeric = [
    ['fullSiteMinPages', t('Unique pages', 'الصفحات الفريدة'), 1, 100],
    [
      'fullSiteMinScrollPages',
      t('Pages reaching scroll depth', 'صفحات بعمق التمرير المطلوب'),
      1,
      100,
    ],
    ['fullSiteMinSeconds', t('Active seconds', 'ثواني النشاط'), 1, 86400],
    ['abandonedThresholdMinutes', t('Abandoned after (min)', 'توقف التسجيل بعد (دقيقة)'), 1, 10080],
    ['providerHesitationSeconds', t('Hesitation threshold (s)', 'حدّ التردّد (ثانية)'), 5, 3600],
  ] as const;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const read = (key: string) => Number(values.get(key));
    const fullSiteMinPages = read('fullSiteMinPages');
    const fullSiteMinScrollPages = read('fullSiteMinScrollPages');
    const requiredPageGroups = values.getAll('groups').map(String);
    if (Math.max(fullSiteMinScrollPages, requiredPageGroups.length) > fullSiteMinPages) {
      setInvalid(true);
      return;
    }
    update.mutate({
      fullSiteMinPages,
      fullSiteMinScrollPages,
      requiredPageGroups,
      fullSiteMinScrollPercent: read('fullSiteMinScrollPercent'),
      fullSiteMinSeconds: read('fullSiteMinSeconds'),
      abandonedThresholdMinutes: read('abandonedThresholdMinutes'),
      providerHesitationSeconds: read('providerHesitationSeconds'),
    });
  }
  return (
    <form
      className="tr-card tr-stack"
      onSubmit={save}
      onChange={() => {
        setInvalid(false);
        if (!update.isPending) update.reset();
      }}
    >
      <div>
        <h3 className="ar-heading">
          {t('Browsing and registration rules', 'قواعد التصفح والتسجيل')}
        </h3>
        <p className="ar-muted">
          {t('All platforms · Last updated (UTC)', 'كل المنصات · آخر تحديث (UTC)')}{' '}
          {stamp(data.updatedAt)}
        </p>
      </div>
      <fieldset className="tr-stack" disabled={!manage || update.isPending} key={data.updatedAt}>
        <div className="tr-fields">
          {numeric.map(([key, title, min, max]) => (
            <label key={key}>
              {title}
              <input
                required
                type="number"
                name={key}
                min={min}
                max={max}
                defaultValue={data[key]}
              />
            </label>
          ))}
          <label>
            {t('Scroll depth', 'عمق التمرير')}
            <select name="fullSiteMinScrollPercent" defaultValue={data.fullSiteMinScrollPercent}>
              {TRACKING_SCROLL.map((value) => (
                <option key={value} value={value}>
                  {value}%
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset>
          <legend>{t('Required page groups', 'فئات الصفحات الإلزامية')}</legend>
          <div className="tr-row">
            {TRACKING_PAGE_GROUPS.map((group) => (
              <label className="tr-check" key={group}>
                <input
                  type="checkbox"
                  name="groups"
                  value={group}
                  defaultChecked={data.requiredPageGroups.includes(group)}
                />
                {label(group)}
              </label>
            ))}
          </div>
        </fieldset>
        {invalid && (
          <p role="alert" className="tr-danger">
            {t(
              'Unique pages must cover the selected groups and the scroll-depth page count.',
              'يجب أن يغطي عدد الصفحات الفريدة الفئات المختارة وعدد صفحات عمق التمرير.',
            )}
          </p>
        )}
        {manage && (
          <button type="submit" className="ar-button ar-button-primary">
            {t('Save rules', 'حفظ القواعد')}
          </button>
        )}
      </fieldset>
      {update.isError && <Failure error={update.error} />}
      {update.isSuccess && (
        <p className="tr-positive" role="status">
          {t('Rules saved', 'تم حفظ القواعد')}
        </p>
      )}
    </form>
  );
}

function DeliveryStatus({ health }: { health: TrackingSettings['health'] }) {
  const { t, n, stamp } = useReportText();
  const endpoints = [
    [t('Install attribution', 'إسناد التثبيت'), health.mmpConfigured],
    [t('Reminders', 'التذكيرات'), health.recoveryConfigured],
    [t('Conversions', 'التحويلات'), health.conversionConfigured],
  ] as const;
  return (
    <section className="tr-card tr-stack">
      <h3 className="ar-heading">{t('Webhook delivery', 'حالة إشعارات الخادم')}</h3>
      <dl className="tr-facts">
        {endpoints.map(([name, configured]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd className={configured ? 'tr-positive' : 'ar-muted'}>
              {configured ? t('Configured', 'مهيّأ') : t('Not configured', 'غير مهيّأ')}
            </dd>
          </div>
        ))}
        <dt>{t('Last install webhook (UTC)', 'آخر إشعار تثبيت (UTC)')}</dt>
        <dd>{health.lastMmpAt ? stamp(health.lastMmpAt) : '—'}</dd>
        <dt>{t('Pending', 'قيد الانتظار')}</dt>
        <dd>{n(health.pending)}</dd>
        <dt>{t('Failed after retries', 'فشل بعد إعادة المحاولة')}</dt>
        <dd className={health.deadLetters ? 'tr-danger' : ''}>{n(health.deadLetters)}</dd>
      </dl>
    </section>
  );
}
