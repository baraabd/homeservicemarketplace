import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { nativeRuntime } from './environment';

export function RuntimeLinks() {
  const navigate = useNavigate();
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
