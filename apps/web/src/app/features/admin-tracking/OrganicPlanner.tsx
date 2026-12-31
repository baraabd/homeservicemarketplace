import { useState } from 'react';
import { Link } from 'react-router';
import { isAxiosError } from 'axios';
import { Check, Copy } from 'lucide-react';
import {
  ORGANIC_CHANNELS,
  ORGANIC_STAGES,
  ORGANIC_TARGETS,
  type OrganicPostInput,
} from '@homeservicemarketplace/contracts';
import { saveOrganicPost, useReport, useReportUpdate } from './tracking-api';
import { campaignKey, organicPlan, postAddress } from './organic-plan';
import { useReportText } from './tracking-copy';
import { Failure, Result } from './elements';

export default function OrganicPlanner() {
  const { t, n } = useReportText();
  const posts = useReport('organic-posts');
  const save = useReportUpdate(saveOrganicPost);
  const [week, setWeek] = useState(1);
  const [channel, setChannel] = useState<OrganicPostInput['channel']>('facebook');
  const [editing, setEditing] = useState<OrganicPostInput>();
  const [copy, setCopy] = useState<'manual' | 'copied'>();
  const [topic, body, destination, goal] = organicPlan[week - 1];
  const status = {
    draft: t('Draft', 'مسوّدة'),
    ready: t('Ready for manual posting', 'جاهز للنشر اليدوي'),
    shared: t('Marked as shared', 'سُجّل نشره يدويًا'),
  };
  function reset() {
    setEditing(undefined);
    setCopy(undefined);
    save.reset();
  }
  return (
    <section className="tr-card tr-stack">
      <h2 className="ar-heading">{t('Organic content calendar', 'تقويم المحتوى المجاني')}</h2>
      <p className="ar-muted">
        {t(
          '13 Syrian Arabic templates. Saving records your plan only. Share manually after reviewing the copy and permissions.',
          '١٣ فكرة باللهجة السورية. الحفظ يسجّل الخطة فقط. راجع النص وحقوق الصور ثم انشر يدويًا. احفظ التغييرات أو تجاهلها قبل تبديل الأسبوع.',
        )}
      </p>
      <Result query={posts}>
        {({ items, canManage }) => {
          const stored = items.find((item) => item.week === week && item.channel === channel);
          const current: OrganicPostInput = editing ??
            stored ?? {
              week,
              channel,
              revision: 0,
              plannedDay: '',
              stage: 'draft',
              body,
              destination,
            };
          const address = postAddress(current);
          const preview = current.body.trim() + '\n' + address;
          const edit = (change: Partial<OrganicPostInput>) => {
            setEditing({ ...current, ...change });
            setCopy(undefined);
            save.reset();
          };
          const conflict = isAxiosError(save.error) && save.error.response?.status === 409;
          return (
            <>
              <div className="tr-fields">
                <label>
                  {t('Content week', 'أسبوع الحملة')}
                  <select
                    disabled={!!editing || save.isPending}
                    value={week}
                    onChange={(event) => {
                      reset();
                      setWeek(Number(event.target.value));
                    }}
                  >
                    {organicPlan.map(([title], i) => (
                      <option key={i} value={i + 1}>
                        {n(i + 1)} · {title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('Social channel', 'قناة النشر')}
                  <select
                    dir="ltr"
                    disabled={!!editing || save.isPending}
                    value={channel}
                    onChange={(event) => {
                      reset();
                      setChannel(event.target.value as OrganicPostInput['channel']);
                    }}
                  >
                    {ORGANIC_CHANNELS.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="tr-row tr-between">
                <h3 lang="ar" dir="rtl">
                  {topic}
                </h3>
                <span className="ar-badge">
                  {t('Goal', 'الهدف')} · {goal}
                </span>
                <span>
                  {t('Posts marked as shared', 'منشورات مسجّلة كمنشورة')}{' '}
                  {n(items.filter((v) => v.stage === 'shared').length)}
                </span>
              </div>
              <form
                className="tr-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    !canManage ||
                    save.isPending ||
                    !current.plannedDay ||
                    current.body.trim().length < 4
                  )
                    return;
                  save.mutate(current, { onSuccess: () => setEditing(undefined) });
                }}
              >
                <fieldset className="tr-stack" disabled={!canManage || save.isPending}>
                  <div className="tr-fields">
                    <label>
                      {t('Planned day', 'اليوم المخطّط')}
                      <input
                        type="date"
                        required
                        value={current.plannedDay}
                        onChange={(event) => edit({ plannedDay: event.target.value })}
                      />
                    </label>
                    <label>
                      {t('Stage', 'حالة المنشور')}
                      <select
                        value={current.stage}
                        onChange={(event) =>
                          edit({ stage: event.target.value as OrganicPostInput['stage'] })
                        }
                      >
                        {ORGANIC_STAGES.map((value) => (
                          <option key={value} value={value}>
                            {status[value]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('Landing page', 'الصفحة المقصودة')}
                      <select
                        dir="ltr"
                        value={current.destination}
                        onChange={(event) =>
                          edit({
                            destination: event.target.value as OrganicPostInput['destination'],
                          })
                        }
                      >
                        {ORGANIC_TARGETS.map((path) => (
                          <option key={path}>{path}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    {t('Post text', 'نص المنشور')}
                    <textarea
                      rows={4}
                      dir="auto"
                      required
                      maxLength={1800}
                      minLength={4}
                      value={current.body}
                      onChange={(event) => edit({ body: event.target.value })}
                    />
                  </label>
                  {canManage && (
                    <div className="tr-row">
                      <button
                        type="submit"
                        className="ar-button ar-button-primary"
                        disabled={!editing || current.body.trim().length < 4 || conflict}
                      >
                        {t('Save plan', 'حفظ الخطة')}
                      </button>
                      {editing && (
                        <button
                          type="button"
                          className="ar-button"
                          onClick={() => {
                            reset();
                            if (conflict) void posts.refetch();
                          }}
                        >
                          {t('Discard changes', 'تجاهل التعديلات')}
                        </button>
                      )}
                    </div>
                  )}
                </fieldset>
                {conflict ? (
                  <p role="alert">
                    {t(
                      'A newer copy is available. Copy your draft before discarding changes to reload.',
                      'حُفظت نسخة أحدث. انسخ نصّك قبل تجاهل تعديلاتك لإعادة تحميلها.',
                    )}
                  </p>
                ) : save.isError ? (
                  <Failure error={save.error} />
                ) : save.isSuccess ? (
                  <p role="status">
                    {t('Saved without publishing.', 'حُفظت الخطة دون إرسال أي منشور.')}
                  </p>
                ) : null}
              </form>
              <label>
                {t('Campaign link', 'رابط الحملة')}
                <input
                  readOnly
                  dir="ltr"
                  value={address}
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <div className="tr-row">
                <button
                  className="ar-button"
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(preview);
                      setCopy('copied');
                    } catch {
                      setCopy('manual');
                    }
                  }}
                >
                  {copy === 'copied' ? (
                    <Check size={16} aria-hidden />
                  ) : (
                    <Copy size={16} aria-hidden />
                  )}
                  {copy === 'copied'
                    ? t('Copied', 'تم النسخ')
                    : t('Copy post with link', 'نسخ المنشور مع الرابط')}
                </button>
                <Link
                  className="tr-action"
                  to={
                    '/admin/tracking?range=30&campaign=' + campaignKey(week) + '&source=' + channel
                  }
                >
                  {t('View attributed visits', 'عرض الزيارات المنسوبة للحملة')}
                </Link>
              </div>
              {copy === 'manual' && (
                <textarea
                  readOnly
                  aria-label={t('Copy manually', 'انسخ يدويًا')}
                  value={preview}
                  onFocus={(event) => event.target.select()}
                />
              )}
              {items.length > 0 && (
                <div className="tr-stack">
                  <h3>{t('Saved calendar', 'التقويم المحفوظ')}</h3>
                  {[...items]
                    .sort((a, b) => a.plannedDay.localeCompare(b.plannedDay))
                    .map((item) => (
                      <button
                        type="button"
                        disabled={!!editing || save.isPending}
                        key={item.week + item.channel}
                        className="ar-button"
                        onClick={() => {
                          reset();
                          setWeek(item.week);
                          setChannel(item.channel);
                        }}
                      >
                        <bdi>
                          {item.plannedDay} · {item.channel}
                        </bdi>{' '}
                        · {n(item.week)} · {status[item.stage]}
                      </button>
                    ))}
                </div>
              )}
            </>
          );
        }}
      </Result>
    </section>
  );
}
