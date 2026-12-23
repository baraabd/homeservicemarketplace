import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';

export type GuestApp = 'seeker' | 'provider';

export function authLink(app: GuestApp, to: '/login' | '/signup') {
  return {
    to,
    state: { app, returnTo: INTENDED_APP_PATHS[app] },
    onClick: () => setIntendedApp(app),
  };
}
