import type { TechnicalApplication } from './technical-monitor';

/** The anonymous endpoint accepts only fixed labels, never an authenticated report. */
export interface TechnicalStartupReport {
  signal: 'WEB_BOOT' | 'GUEST_RUNTIME' | 'AUTH_NETWORK';
  application: TechnicalApplication;
}
