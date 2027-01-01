import { useQuery } from '@tanstack/react-query';
import type {
  StaffActionInput,
  StaffActionResult,
  StaffArea,
  StaffChangeInput,
  StaffDirectory,
  StaffInviteInput,
  StaffMember,
  StaffWorkResponse,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';

const teamUrl = '/v1/admin/team';
const workUrl = '/v1/staff/work';
const privateQuery = {
  gcTime: 0,
  staleTime: 0,
  retry: false,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
  refetchInterval: 30_000,
} as const;

export function useTeam(id: string) {
  return useQuery({
    ...privateQuery,
    queryKey: ['staff-directory', id],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<StaffDirectory>(teamUrl, { signal });
      if (data.otpChannel !== 'email' && data.otpChannel !== 'whatsapp')
        throw new Error('Staff sign-in method is unavailable');
      return data;
    },
  });
}
export type Decision = { userId: string; body: StaffChangeInput } | { body: StaffInviteInput };
export async function saveDecision(decision: Decision) {
  const path =
    'userId' in decision
      ? teamUrl + '/' + encodeURIComponent(decision.userId)
      : teamUrl + '/invite';
  return (await api.post<{ member: StaffMember }>(path, decision.body)).data.member;
}
export function useWork(id: string, area?: StaffArea, cursor?: string) {
  return useQuery<StaffWorkResponse>({
    ...privateQuery,
    refetchInterval: (query) => (query.state.data?.area === 'support' ? 20_000 : 30_000),
    queryKey: ['staff-work', id, area, cursor],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<StaffWorkResponse>(workUrl, {
        params: { area, cursor },
        signal,
      });
      if (!data.areas.includes(data.area) || (area && data.area !== area))
        throw new Error('Invalid work area');
      return data;
    },
  });
}
export async function workCommand(body: StaffActionInput) {
  return (await api.post<StaffActionResult>(workUrl, body)).data;
}
