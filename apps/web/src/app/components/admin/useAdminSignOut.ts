import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';

/** Share the authenticated logout and login redirect across the two admin shells. */
export function useAdminSignOut() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const busy = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  async function signOut() {
    if (busy.current) return;
    busy.current = true;
    setSigningOut(true);
    setSignOutError(false);
    try {
      await logout();
      navigate('/login?app=admin', { replace: true });
    } catch {
      setSignOutError(true);
    } finally {
      busy.current = false;
      setSigningOut(false);
    }
  }

  return { signOut, signingOut, signOutError };
}
