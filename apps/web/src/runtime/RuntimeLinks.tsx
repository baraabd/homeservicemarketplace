import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-provider';
import { isTechnicalOnlySession } from '../lib/technical-access';
import { nativeRuntime } from './environment';

export function RuntimeLinks() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const account = isTechnicalOnlySession(user?.roles) ? undefined : user?.id;
  useEffect(() => {
    if (!nativeRuntime || import.meta.env.VITE_APP_SURFACE !== 'unified' || !account) return;
    const request = new AbortController();
    void import('./notifications')
      .then(({ upgradeCustomerPush }) => upgradeCustomerPush(request.signal))
      .catch(() => undefined);
    return () => request.abort();
  }, [account]);
  useEffect(() => {
    if (!nativeRuntime) return;
    let active = true;
    let dispose: (() => void) | undefined;
    void import('./links')
      .then(({ subscribeToLinks }) => {
        if (active) dispose = subscribeToLinks((path) => void navigate(path));
      })
      .catch(() => undefined);
    return () => {
      active = false;
      dispose?.();
    };
  }, [navigate]);
  return null;
}
