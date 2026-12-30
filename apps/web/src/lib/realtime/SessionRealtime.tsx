import { currentAccessToken } from '../../runtime/session';
import { useSessionRenewal } from '../use-session-renewal';
import { useNotificationArrivalWatcher } from './notification-arrival-watcher';
import { readRealtimeRuntime } from './runtime';
import { useRealtimeSocket } from './use-realtime-socket';

interface Props {
  userId: string;
  technicalOnly: boolean;
}

/** One bridge per signed-in session. Both arrival watchers survive route
 * changes and share deduplication with events received on this connection. */
export default function SessionRealtime({ userId, technicalOnly }: Props) {
  useSessionRenewal(userId);
  const identity = { enabled: !technicalOnly, currentUserId: userId };
  useRealtimeSocket({
    ...identity,
    loadRuntime: readRealtimeRuntime,
    // The browser supplies the HttpOnly access cookie during the handshake.
    getToken: currentAccessToken,
  });
  useNotificationArrivalWatcher({ ...identity, experience: 'seeker' });
  useNotificationArrivalWatcher({ ...identity, experience: 'provider' });
  return null;
}
