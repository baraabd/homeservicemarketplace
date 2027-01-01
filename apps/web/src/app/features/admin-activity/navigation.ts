import {
  isValidEntityCode,
  normalizeEntityCode,
  type ActivitySection,
} from '@homeservicemarketplace/contracts';
import { useLocation, useNavigate } from 'react-router';

export type ActivityKind = Exclude<ActivitySection, 'users'> | 'map';
export type ActivityArea = ActivitySection | 'analytics' | 'audit';
export type ProfileTab = Exclude<ActivitySection, 'users'> | 'accepted';

const areas: ActivityArea[] = [
  'users',
  'requests',
  'drafts',
  'bids',
  'chats',
  'cases',
  'analytics',
  'audit',
];
const profileTabs: ProfileTab[] = ['requests', 'drafts', 'bids', 'accepted', 'chats', 'cases'];
const validId = /^[a-zA-Z0-9_-]{1,128}$/;

export const areaPath = (area: ActivityArea) =>
  area === 'users' ? '/admin/users' : '/admin/users?view=' + area;

export function readActivityLocation(search: string) {
  const params = new URLSearchParams(search);
  const area = areas.find((key) => params.get('view') === key) ?? 'users';
  const raw = params.get('record');
  const normalized = normalizeEntityCode(raw ?? '');
  const id = isValidEntityCode(normalized) ? normalized : raw;
  const tab = params.get('tab') || undefined;
  const profileTab = profileTabs.find((key) => key === tab);
  if (!id || !validId.test(id) || area === 'analytics' || area === 'audit') return { area };
  if (area === 'users') return { area, userId: id, profileTab };
  return {
    area,
    detail: { kind: area === 'requests' && tab === 'map' ? ('map' as const) : area, id, tab },
  };
}

/** Only identifiers go in the address bar. Filter text and saved searches stay in memory. */
export function useActivityNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const page = readActivityLocation(location.search);
  function stateForNext() {
    return {
      fromActivity: true,
      previousArea: page.area,
      previousProfile: !!page.userId,
      previousDetail: page.detail?.kind,
      depth: (location.state?.depth ?? 0) + 1,
    };
  }
  function open(kind: ActivityKind | 'users', id: string, tab?: string) {
    if (!validId.test(id)) return;
    const params = new URLSearchParams({ view: kind === 'map' ? 'requests' : kind, record: id });
    if (kind === 'map') params.set('tab', 'map');
    else if (tab) params.set('tab', tab);
    navigate({ pathname: '/admin/users', search: params.toString() }, { state: stateForNext() });
  }
  function selectProfileTab(tab: ProfileTab) {
    if (!page.userId) return;
    const params = new URLSearchParams({ view: 'users', record: page.userId, tab });
    navigate(
      { pathname: '/admin/users', search: params.toString() },
      { replace: true, state: location.state },
    );
  }
  function back() {
    if (location.state?.fromActivity === true) navigate(-1);
    else navigate(areaPath(page.area), { replace: true });
  }
  return { ...page, open, back, selectProfileTab, stateForNext };
}
