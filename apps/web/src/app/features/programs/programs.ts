import type { MyPrograms, ProgramOffer, RewardPlan } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { nativeRuntime } from '../../../runtime/environment';

export function invitationCode(search: string) {
  const values = new URLSearchParams(search).getAll('ref');
  return values.length === 1 && /^[0-9a-f]{12}$/iu.test(values[0]) ? values[0].toUpperCase() : null;
}

// Keep the invite in the existing auth return target. A reload or OTP handoff
// retains it without leaving a pending claim for the next person on the device.
export function invitationTarget(search: string) {
  const code = invitationCode(search);
  return code ? '/provider/invitation?ref=' + code : '/provider';
}

export function inviteUrl(code: string) {
  const origin =
    import.meta.env.VITE_CANONICAL_WEB_ORIGIN ||
    (nativeRuntime ? 'https://bamrak.com' : window.location.origin);
  const url = new URL('/explore/pro', origin);
  url.searchParams.set('ref', code);
  return url.href;
}

export function rewardPlan(code: RewardPlan, ar: boolean) {
  return {
    pro: ar ? 'الفضية' : 'Silver',
    pro_plus: ar ? 'الذهبية' : 'Gold',
    business: ar ? 'الورش والشركات' : 'Workshops & companies',
  }[code];
}

export function duration(value: number, ar: boolean, unit: 'day' | 'month' = 'day') {
  return new Intl.NumberFormat(ar ? 'ar-SY-u-nu-latn' : 'en', {
    style: 'unit',
    unit,
    unitDisplay: 'long',
  }).format(value);
}

export const publicOffer = {
  queryKey: ['programs', 'offer'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (await api.get<ProgramOffer>('/v1/programs/offer', { signal, withCredentials: false })).data,
  retry: false,
  staleTime: 30_000,
};

const endpoint = '/v1/me/programs';
export const myPrograms = (userId: string) => ({
  queryKey: ['provider', 'programs', userId],
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const { data } = await api.get<MyPrograms>(endpoint, { signal });
    if (!data?.settings || !data.referrals || !Array.isArray(data.rewards))
      throw new Error('Invalid programs response');
    return data;
  },
  retry: false,
  staleTime: 15_000,
});

export async function submitProgram(
  action: 'claim' | 'ambassador',
  payload: Record<string, string>,
) {
  const { data } = await api.post<{ ok: boolean }>(endpoint + '/' + action, payload);
  if (data?.ok !== true) throw new Error('Program action was not confirmed');
}
