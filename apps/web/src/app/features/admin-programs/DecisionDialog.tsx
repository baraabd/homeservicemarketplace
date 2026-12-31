import { useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import {
  SYRIAN_GOVERNORATES,
  type AmbassadorState,
  type ProgramSettings,
} from '@homeservicemarketplace/contracts';
import { listAdminProviders } from '../../../lib/admin/admin-providers-api';
import { DirectoryError, DirectorySearch } from '../admin-directory/components/DirectoryPrimitives';
import { ReviewDialog } from '../admin-provider-review/components/ReviewDialog';
import { governorateLabel } from '../programs/governorates';
import { type Decision, useProgramDecision, useProgramText } from './programs';

type Selection = { id: string; name: string };

function ProviderPicker({ actor, choose }: { actor: string; choose: (value: Selection) => void }) {
  const { t, ar } = useProgramText();
  const [query, setQuery] = useState('');
  const list = useQuery({
    queryKey: ['admin-programs-candidates', actor, query],
    queryFn: ({ signal }) =>
      listAdminProviders(
        { query, status: 'ACTIVE', country: 'SY', identityState: 'VERIFIED', limit: 10 },
        signal,
      ),
    enabled: !!query,
    retry: false,
    gcTime: 0,
  });
  return (
    <div className="pg-candidates">
      <DirectorySearch semantic value={query} onSearch={setQuery} isAr={ar} />
      {query &&
        (list.isError ? (
          <DirectoryError isAr={ar} error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <p role="status">{t('Searching…', 'جارٍ البحث…')}</p>
        ) : !list.data.items.length ? (
          <p role="status">
            {t('No active professionals found.', 'لم يتم العثور على مهنيين نشطين.')}
          </p>
        ) : (
          <>
            {list.data.items.map((provider) => (
              <button
                type="button"
                className="ar-button"
                key={provider.id}
                onClick={() => choose({ id: provider.id, name: provider.displayName })}
              >
                <bdi>{provider.displayName}</bdi>{' '}
                <bdi className="ar-muted">{provider.email ?? provider.serviceAreaCity}</bdi>
              </button>
            ))}
            {list.data.nextCursor && (
              <p>
                {t(
                  'Refine the name or email to see a closer match.',
                  'حدّد الاسم أو البريد بدقة لعرض نتائج أقرب.',
                )}
              </p>
            )}
          </>
        ))}
    </div>
  );
}

type Status = Exclude<AmbassadorState, 'PENDING'>;
type Props = {
  actor: string;
  action: Decision;
  settings: ProgramSettings;
  openerRef: RefObject<HTMLButtonElement>;
  close: (success: boolean) => void;
};
export function DecisionDialog({ actor, action, settings, openerRef, close }: Props) {
  const { t, ar, states, num, kinds, plans } = useProgramText();
  const update = useProgramDecision(actor);
  const row = 'row' in action ? action.row : undefined;
  const application = row?.ambassador;
  const assignment = action.kind === 'appoint' || action.kind === 'ambassador';
  const [provider, choose] = useState<Selection>();
  const [area, setArea] = useState(application?.area ?? '');
  const [governorate, setGovernorate] = useState(application?.governorate ?? '');
  const [status, setStatus] = useState<Status>(
    application && application.status !== 'PENDING' ? application.status : 'ACTIVE',
  );
  const [reason, setReason] = useState('');
  const titles = {
    settings: t('Confirm program settings', 'تأكيد إعدادات البرامج'),
    reconcile: t('Recheck eligibility', 'إعادة فحص الأهلية'),
    appoint: t('Appoint ambassador', 'تعيين سفير'),
    ambassador: t('Review ambassador', 'مراجعة السفير'),
    reject: t('Reject referral', 'رفض الإحالة'),
    grant: t('Grant reward', 'منح المكافأة'),
    revoke: t('Revoke reward', 'إلغاء المكافأة'),
  };
  const notes = {
    settings: t(
      'Enabled offers can issue benefits automatically. Verify the terms before saving.',
      'يمكن للبرامج المفعّلة منح مزايا تلقائياً. راجع الشروط قبل الحفظ.',
    ),
    reconcile: t(
      'Run the eligibility check now. This can grant founder offers and qualify referrals.',
      'قد يؤدي الفحص الآن إلى منح عروض المؤسسين وتأهيل الإحالات.',
    ),
    appoint: t(
      'Choose an active, verified professional in Syria without an existing ambassador application.',
      'اختر مهنياً نشطاً وموثّقاً في سوريا لم يقدّم طلب انضمام إلى برنامج السفراء.',
    ),
    ambassador: t(
      'Confirm the decision and the area served by this professional.',
      'حدّد القرار والمحافظة والمنطقة التي يخدمها المهني.',
    ),
    reject: t(
      'This permanently rejects the referral and cancels associated rewards.',
      'سيتم رفض الإحالة نهائياً وإلغاء المكافآت المرتبطة بها.',
    ),
    grant: t(
      'Approve the listed plan and duration for this professional.',
      'اعتمد الباقة والمدة الموضّحتين لهذا المهني.',
    ),
    revoke: t(
      'Permanently remove this benefit, including any associated founder badge. Used days cannot be recovered.',
      'سيُلغى الاستحقاق نهائياً مع شارة المؤسس المرتبطة به إن وُجدت. لا تُسترد الأيام المستخدمة.',
    ),
  };
  const http = isAxiosError(update.error) ? update.error.response?.status : undefined;
  const blocked = update.isPending || (update.isError && http !== 400 && http !== 422);
  const error =
    http === 401 || http === 403
      ? t('Permission denied.', 'لا تملك صلاحية تنفيذ الإجراء.')
      : http === 409
        ? t(
            'The record changed or is no longer eligible. Refresh and review it again.',
            'تغيّر السجل أو لم يعد مؤهلاً. حدّث الصفحة ثم راجع البيانات.',
          )
        : http === 400 || http === 422
          ? t('Review the entered values and try again.', 'راجع القيم المدخلة وحاول مجدداً.')
          : t(
              'Result unconfirmed. Refresh and check the record before retrying.',
              'تعذّر تأكيد النتيجة. حدّث الصفحة وتحقّق من السجل قبل إعادة المحاولة.',
            );
  const danger =
    action.kind === 'reject' || action.kind === 'revoke' || (assignment && status !== 'ACTIVE');
  const valid =
    reason.trim().length >= 5 &&
    (!assignment ||
      (area.trim().length >= 2 &&
        governorate &&
        (status !== 'ACTIVE' || settings.ambassadorsEnabled))) &&
    (action.kind !== 'appoint' || provider);
  return (
    <ReviewDialog
      open
      title={titles[action.kind]}
      description={notes[action.kind]}
      openerRef={openerRef}
      onClose={() => {
        if (!update.isPending) close(false);
      }}
    >
      {row && (
        <div className="ar-banner ar-wrap">
          <div>
            <strong>
              <bdi>{row.name}</bdi>
            </strong>{' '}
            · {states[row.status]}
            {row.referredName && (
              <p>
                {t('Invited professional', 'المهني المدعو')} · <bdi>{row.referredName}</bdi>
              </p>
            )}
            {row.reward && (
              <p>
                {kinds[row.reward.kind]} · <bdi>{plans[row.reward.planCode]}</bdi> ·{' '}
                {num(row.reward.days)} {t('days', 'يوم')}
              </p>
            )}
          </div>
        </div>
      )}
      {action.kind === 'settings' && <Terms values={action.values} />}
      {action.kind === 'appoint' &&
        (provider ? (
          <div className="pg-row">
            <bdi>{provider.name}</bdi>
            <button
              type="button"
              className="ar-button"
              disabled={update.isPending}
              onClick={() => choose(undefined)}
            >
              {t('Change professional', 'تغيير المهني')}
            </button>
          </div>
        ) : (
          <ProviderPicker actor={actor} choose={choose} />
        ))}
      <form
        className="ar-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || blocked) return;
          update.mutate(
            {
              action,
              reason: reason.trim(),
              assignment: {
                area: area.trim(),
                governorate,
                status,
                providerProfileId: provider?.id ?? '',
              },
            },
            { onSuccess: () => close(true) },
          );
        }}
      >
        {assignment && (
          <>
            {application && (
              <label className="ar-label">
                {t('Decision', 'القرار')}
                <select
                  className="ar-input"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Status)}
                >
                  <option value="ACTIVE" disabled={!settings.ambassadorsEnabled}>
                    {states.ACTIVE}
                  </option>
                  <option value="SUSPENDED">{states.SUSPENDED}</option>
                  <option value="REJECTED">{states.REJECTED}</option>
                </select>
              </label>
            )}
            <label className="ar-label">
              {t('Governorate', 'المحافظة')}
              <select
                className="ar-input"
                required
                value={governorate}
                onChange={(e) => setGovernorate(e.target.value)}
              >
                <option value="">{t('Select governorate', 'اختر المحافظة')}</option>
                {SYRIAN_GOVERNORATES.map((name) => (
                  <option key={name} value={name}>
                    {governorateLabel(name, ar)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ar-label">
              {t('Town or district', 'البلدة أو الحي')}
              <input
                required
                className="ar-input"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                minLength={2}
                maxLength={80}
              />
            </label>
          </>
        )}
        <label className="ar-label">
          {t('Decision reason', 'سبب القرار')}
          <textarea
            required
            minLength={5}
            maxLength={240}
            rows={2}
            className="ar-input"
            aria-describedby="reason-limit"
            value={reason}
            onChange={(e) => setReason(e.target.value.replace(/\s+/gu, ' '))}
          />
        </label>
        <p id="reason-limit" className="ar-muted">
          {t(
            'Use 5–240 characters. This reason is recorded in the audit log.',
            'اكتب من ٥ إلى ٢٤٠ حرفاً. يُحفظ السبب في سجل التدقيق.',
          )}
        </p>
        {update.isError && (
          <p className="ar-banner ar-banner-danger" role="alert">
            {error}
          </p>
        )}
        <div className="ar-actions">
          <button
            type="submit"
            className={'ar-button ' + (danger ? 'ar-button-danger' : 'ar-button-primary')}
            disabled={blocked || !valid}
          >
            {update.isPending ? t('Saving…', 'جارٍ الحفظ…') : t('Confirm', 'تأكيد')}
          </button>
          <button
            type="button"
            className="ar-button"
            disabled={update.isPending}
            onClick={() => close(false)}
          >
            {t('Cancel', 'تراجع')}
          </button>
        </div>
      </form>
    </ReviewDialog>
  );
}

function Terms({ values: s }: { values: ProgramSettings }) {
  const { t, tabs, num, plans } = useProgramText();
  const off = t('Off', 'متوقف');
  return (
    <div className="ar-banner">
      <div>
        <strong>
          {t('Reward plan', 'باقة المكافآت')} · <bdi>{plans[s.planCode]}</bdi>
        </strong>
        <p>
          {tabs.founders} ·{' '}
          {s.foundersEnabled
            ? num(s.founderLimit) +
              t(' places for ', ' مقعد لمدة ') +
              num(s.founderMonths) +
              t(' months', ' شهر')
            : off}
        </p>
        <p>
          {tabs.referrals} ·{' '}
          {s.referralsEnabled
            ? num(s.referralDays) +
              t(' days each, plus ', ' يوم لكل إحالة مع ') +
              num(s.milestoneDays) +
              t(' extra days every ', ' يوم إضافي كل ') +
              num(s.milestoneCount) +
              t(' referrals', ' إحالات')
            : off}
        </p>
        <p>
          {tabs.ambassadors} ·{' '}
          {s.ambassadorsEnabled
            ? num(s.weeklyGoal) +
              t(' weekly goal, extra days per referral ', ' هدف أسبوعي، أيام إضافية لكل إحالة ') +
              num(s.referralsEnabled ? s.ambassadorDays : 0)
            : off}
        </p>
      </div>
    </div>
  );
}
