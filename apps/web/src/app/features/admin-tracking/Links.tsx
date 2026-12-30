import { useState, type FormEvent } from 'react';
import { Copy, Plus } from 'lucide-react';
import { TRACKING_DESTINATIONS, type TrackingLinkItem } from '@homeservicemarketplace/contracts';
import { useReportText } from './tracking-copy';
import { useFilters } from './tracking-filters';
import { createLink, toggleLink, useReport, useReportUpdate } from './tracking-api';
import { DataTable, Drawer, Empty, Failure, Result } from './elements';

function publicAddress(link: TrackingLinkItem) {
  const app = link.appDeepLink;
  const providerPage = (path: string) => path.startsWith('/provider') || path === '/explore/pro';
  const provider =
    app &&
    (providerPage(app) ||
      (['/signup', '/login'].includes(app) && providerPage(link.destinationUrl)));
  const prefix = app ? (provider ? 'provider/' : 'customer/') : '';
  return new URL(
    `/r/${prefix}${encodeURIComponent(link.slug)}`,
    import.meta.env.VITE_CANONICAL_WEB_ORIGIN || window.location.origin,
  ).href;
}

function CopyLink({ link }: { link: TrackingLinkItem }) {
  const { t } = useReportText();
  const url = publicAddress(link);
  const [copied, setCopied] = useState<boolean>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <>
      <button className="tr-action" disabled={!link.isActive} onClick={() => void copy()}>
        <Copy aria-hidden size={15} />
        {t('Copy', 'نسخ')}
      </button>
      {copied === true && <small role="status">{t('Copied', 'تم النسخ')}</small>}
      {copied === false && (
        <input
          dir="ltr"
          readOnly
          aria-label={t('Copy this link', 'انسخ هذا الرابط')}
          value={url}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  );
}

export function Links({ manage }: { manage: boolean }) {
  const { t, n, pct } = useReportText();
  const { common, cursor, change, live } = useFilters();
  const query = useReport('links', { ...common, cursor }, live);
  const toggle = useReportUpdate(toggleLink);
  const [creating, setCreating] = useState(false);
  const title = t('Link performance', 'أداء الروابط');
  return (
    <section className="tr-card tr-stack">
      <div className="tr-row tr-between">
        <div>
          <h3 className="ar-heading">{title}</h3>
          <p className="ar-muted">
            {t(
              'Conversion is completed registrations per link open. Select a link to inspect its events.',
              'التحويل هو نسبة التسجيلات المكتملة إلى مرات فتح الرابط. اختر الرابط لعرض أحداثه.',
            )}
          </p>
        </div>
        {manage && (
          <button className="ar-button ar-button-primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden size={17} />
            {t('Create link', 'إنشاء رابط')}
          </button>
        )}
      </div>
      {toggle.isError && <Failure error={toggle.error} />}
      <Result query={query}>
        {({ items, nextCursor }) =>
          !items.length ? (
            <Empty />
          ) : (
            <DataTable
              title={title}
              next={nextCursor}
              columns={[
                t('Link', 'الرابط'),
                t('Channel / Campaign', 'القناة / الحملة'),
                t('Opens', 'الفتح'),
                t('Visits', 'الزيارات'),
                t('Full site', 'تصفح كامل'),
                t('Installs', 'التثبيت'),
                t('Signups', 'التسجيلات'),
                t('Conversion', 'التحويل'),
                t('Status', 'الحالة'),
              ]}
            >
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button
                      className="tr-action"
                      onClick={() =>
                        change({
                          tab: 'events',
                          linkId: item.id,
                          category: undefined,
                          eventName: undefined,
                          search: undefined,
                        })
                      }
                    >
                      {item.name}
                    </button>
                    <small dir="ltr">{publicAddress(item)}</small>
                    <small dir="ltr">
                      {item.destinationUrl}
                      {item.appDeepLink && ` · ${item.appDeepLink}`}
                    </small>
                    <CopyLink link={item} />
                  </td>
                  <td>
                    <bdi>{item.channel}</bdi> / <bdi>{item.campaign}</bdi>
                  </td>
                  <td>{n(item.clicks)}</td>
                  <td>{n(item.visits)}</td>
                  <td>{n(item.fullSiteBrowsers)}</td>
                  <td>{n(item.installs)}</td>
                  <td>{n(item.signups)}</td>
                  <td>{pct(item.conversionPercent)}</td>
                  <td>
                    <span className="ar-badge">
                      {item.isActive ? t('Active', 'نشط') : t('Paused', 'متوقف')}
                    </span>
                    {manage && (
                      <button
                        className="tr-action"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ id: item.id, isActive: !item.isActive })}
                      >
                        {item.isActive ? t('Pause', 'إيقاف') : t('Activate', 'تفعيل')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          )
        }
      </Result>
      {creating && manage && (
        <Drawer title={t('New tracking link', 'رابط تتبّع جديد')} close={() => setCreating(false)}>
          <NewLink
            close={() => {
              setCreating(false);
              change({
                cursor: undefined,
                linkId: undefined,
                campaign: undefined,
                source: undefined,
              });
            }}
          />
        </Drawer>
      )}
    </section>
  );
}

function NewLink({ close }: { close: () => void }) {
  const { t } = useReportText();
  const create = useReportUpdate(createLink);
  const [invalid, setInvalid] = useState(false);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const validAttribution = (value: string) =>
      /^[\p{L}\p{N} _.-]{1,80}$/u.test(value) && !/(?:\p{N}[ .-]?){7}/u.test(value);
    if (!validAttribution(get('channel')) || !validAttribution(get('campaign'))) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    create.mutate(
      {
        slug: get('slug'),
        name: get('name'),
        channel: get('channel'),
        campaign: get('campaign'),
        destinationUrl: get('destinationUrl'),
        appDeepLink: get('appDeepLink') || undefined,
      },
      { onSuccess: close },
    );
  }
  return (
    <form className="tr-stack" onSubmit={save}>
      <p className="ar-muted">
        {t(
          'Use a unique slug with lowercase letters, digits and hyphens. Keep names and contact details out of campaign data.',
          'اختر رمزاً فريداً بحروف إنجليزية صغيرة وأرقام وشرطات. لا تضع أسماء أشخاص أو بيانات تواصل في الحملة.',
        )}
      </p>
      <label>
        {t('Link name', 'اسم الرابط')}
        <input name="name" required maxLength={100} dir="auto" />
      </label>
      <label>
        {t('Slug', 'رمز الرابط')}
        <input
          name="slug"
          required
          dir="ltr"
          pattern="[a-z0-9][a-z0-9\-]{1,63}"
          maxLength={64}
          placeholder="winter-2027"
        />
      </label>
      <label>
        {t('Channel', 'القناة')}
        <input name="channel" required maxLength={80} dir="auto" />
      </label>
      <label>
        {t('Campaign name', 'اسم الحملة')}
        <input name="campaign" required maxLength={80} dir="auto" />
      </label>
      <label>
        {t('Web destination', 'وجهة الموقع')}
        <select name="destinationUrl" dir="ltr">
          {TRACKING_DESTINATIONS.map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
      </label>
      <label>
        {t('App destination', 'وجهة التطبيق')}
        <select name="appDeepLink">
          <option value="">{t('Website only', 'الموقع فقط')}</option>
          {TRACKING_DESTINATIONS.map((path) => (
            <option key={path} dir="ltr">
              {path}
            </option>
          ))}
        </select>
      </label>
      {invalid && (
        <p role="alert" className="tr-danger">
          {t(
            'Use letters, spaces, short numbers, dots, hyphens and underscores for channels and campaigns.',
            'استخدم حروفاً ومسافات وأرقاماً قصيرة ونقاطاً وشرطات وشرطات سفلية في القناة والحملة.',
          )}
        </p>
      )}
      {create.isError && <Failure error={create.error} />}
      <button className="ar-button ar-button-primary" disabled={create.isPending} type="submit">
        {t('Create link', 'إنشاء الرابط')}
      </button>
    </form>
  );
}
