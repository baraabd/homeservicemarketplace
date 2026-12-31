import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type {
  AmbassadorState,
  ProgramReport,
  ProgramRow,
  ProgramSettings,
  ProgramTab,
  RewardPlan,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { rewardPlan } from '../programs/programs';
import { useLang } from '../../i18n/LanguageContext';

const endpoint = '/v1/admin/programs';
const rewardStates = ['PENDING', 'GRANTED', 'REVOKED'] as const;
export const statuses = {
  ambassadors: ['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED'],
  founders: rewardStates,
  referrals: ['PENDING', 'QUALIFIED', 'REJECTED'],
  rewards: rewardStates,
} as const satisfies Record<ProgramTab, readonly ProgramRow['status'][]>;
export function useProgramText() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  return {
    t,
    ar,
    plans: {
      pro: rewardPlan('pro', ar),
      pro_plus: rewardPlan('pro_plus', ar),
      business: rewardPlan('business', ar),
    } satisfies Record<RewardPlan, string>,
    num: (n: number) => n.toLocaleString(lang),
    date: (iso: string) =>
      new Date(iso).toLocaleDateString(lang, { dateStyle: 'medium', calendar: 'gregory' }),
    tabs: {
      ambassadors: t('Ambassadors', 'السفراء'),
      founders: t('Founding professionals', 'المهنيون المؤسسون'),
      referrals: t('Referrals', 'الإحالات'),
      rewards: t('Rewards', 'المكافآت'),
      settings: t('Program settings', 'إعدادات البرامج'),
    },
    states: {
      PENDING: t('Pending', 'قيد الانتظار'),
      ACTIVE: t('Active', 'نشط'),
      SUSPENDED: t('Suspended', 'موقوف'),
      REJECTED: t('Rejected', 'مرفوض'),
      GRANTED: t('Granted', 'ممنوحة'),
      REVOKED: t('Revoked', 'ملغاة'),
      QUALIFIED: t('Qualified', 'مؤهلة'),
    },
    kinds: {
      FOUNDER: t('Founder offer', 'عرض المؤسس'),
      REFERRAL: t('Referral', 'إحالة'),
      MILESTONE: t('Referral bonus', 'مكافأة بلوغ الهدف'),
      AMBASSADOR: t('Ambassador bonus', 'مكافأة السفير'),
    },
  };
}

export function programFilters(params: URLSearchParams) {
  const tab =
    (Object.keys(statuses) as ProgramTab[]).find((key) => params.get('tab') === key) ??
    'ambassadors';
  const status = statuses[tab].find((item) => item === params.get('status'));
  const page = Number(params.get('page'));
  return {
    tab,
    status,
    page: Number.isSafeInteger(page) && page > 0 && page < 100000 ? page : 1,
    q: params.get('q')?.trim().slice(0, 80) || undefined,
  };
}

export function usePrograms(actor: string, filters: ReturnType<typeof programFilters>) {
  return useQuery({
    queryKey: ['admin-programs', actor, filters],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<ProgramReport>(endpoint, { params: filters, signal });
      if (
        !data?.settings ||
        !data.counts ||
        !Array.isArray(data.rows) ||
        typeof data.canManage !== 'boolean'
      )
        throw new Error('Invalid program report');
      return data;
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export type Decision =
  | { kind: 'settings'; values: ProgramSettings }
  | { kind: 'reconcile' }
  | { kind: 'appoint' }
  | { kind: 'ambassador'; row: ProgramRow }
  | { kind: 'reject'; row: ProgramRow }
  | { kind: 'grant' | 'revoke'; row: ProgramRow };

type Assignment = {
  providerProfileId: string;
  status: Exclude<AmbassadorState, 'PENDING'>;
  governorate: string;
  area: string;
};

function submitDecision({
  action,
  reason,
  assignment,
}: {
  action: Decision;
  reason: string;
  assignment: Assignment;
}) {
  const id = 'row' in action ? encodeURIComponent(action.row.id) : '';
  const { governorate, area, status, providerProfileId } = assignment;
  switch (action.kind) {
    case 'settings':
      return api.put(endpoint + '/settings', { ...action.values, reason });
    case 'reconcile':
      return api.post(endpoint + '/reconcile', { reason });
    case 'appoint':
      return api.post(endpoint + '/ambassadors', { governorate, area, providerProfileId, reason });
    case 'ambassador':
      return api.post(endpoint + '/ambassadors/' + id, { governorate, area, status, reason });
    case 'reject':
      return api.post(endpoint + '/referrals/' + id, { reason });
    case 'grant':
    case 'revoke':
      return api.post(endpoint + '/rewards/' + id, {
        status: action.kind === 'grant' ? 'GRANTED' : 'REVOKED',
        reason,
      });
  }
}

export function useProgramDecision(actor: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (input: Parameters<typeof submitDecision>[0]) => {
      const { data } = await submitDecision(input);
      if (data?.ok !== true) throw new Error('Unconfirmed program update');
    },
    retry: false,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['admin-programs', actor] }),
    onError: (error) => {
      if (isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0)) {
        void cache.invalidateQueries({ queryKey: ['admin-programs', actor] });
      }
    },
  });
}
